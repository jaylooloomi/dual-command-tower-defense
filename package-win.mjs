import {execFileSync} from 'node:child_process'
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join,resolve} from 'node:path'

if(process.platform!=='win32'||process.arch!=='x64'||!process.version.startsWith('v24.')){
 throw Error('Build with the signed Windows x64 release of Node 24')
}
const system=join(process.env.SystemRoot,'System32')
// Windows PowerShell 5.1 must not load PowerShell 7's module path: on GitHub runners that breaks Security cmdlets.
function signatureEnv(){
 const {PSModulePath,...env}=process.env
 return {...env,PACK_RUNTIME:process.execPath}
}
execFileSync(join(system,'WindowsPowerShell/v1.0/powershell.exe'),[
 '-NoProfile','-NonInteractive','-Command',
 '$s=Get-AuthenticodeSignature -LiteralPath $env:PACK_RUNTIME; if($s.Status -ne "Valid" -or $s.SignerCertificate.Subject -notmatch "OpenJS Foundation"){exit 1}'
],{env:signatureEnv(),windowsHide:true})

// PACK_WORK and PACK_OUT let a local run keep its scratch files and ZIP outside the repository.
const work=process.env.PACK_WORK||'test-results'
const archive=resolve(process.env.PACK_OUT||'DualCommand-Windows-x64.zip')
mkdirSync(work,{recursive:true})
const license=join(work,'node-'+process.version+'-LICENSE')
if(!existsSync(license)){
 const response=await fetch('https://raw.githubusercontent.com/nodejs/node/'+process.version+'/LICENSE',{signal:AbortSignal.timeout(30000)})
 if(!response.ok)throw Error('Unable to retrieve runtime notices')
 writeFileSync(license,await response.text())
}
const notice=readFileSync(license,'utf8')
if(!notice.startsWith('Node.js is licensed')||notice.length<50000)throw Error('Incomplete Node notices')
const stage=mkdtempSync(join(work,'windows-'))
function copy(path,target=path){
 mkdirSync(join(stage,target,'..'),{recursive:true})
 copyFileSync(path,join(stage,target))
}
copy(process.execPath,'node.exe')
copy(license,'licenses/node.txt')
// three is bundled into the browser script, so only its notice ships. ws and zod run on the server.
copy('node_modules/three/LICENSE','licenses/three.txt')
for(const dep of ['ws','zod']){
 copy('node_modules/'+dep+'/LICENSE','licenses/'+dep+'.txt')
}
for(const dep of ['ws','zod']){
 const path='node_modules/'+dep
 for(const file of readdirSync(path,{recursive:true})){
  if(/(^|[\\/])src[\\/]/.test(file))continue
  if(/\.[cm]?js$|(^|[\\/])package\.json$/.test(file))copy(join(path,file))
 }
}
// Rules only: router.ts and the AI adapters are not shipped.
for(const f of ['room.ts','geometry.ts','session.ts','server.ts'])copy(f)
for(const f of ['Play.cmd','launch.mjs','START.html'])copy('portable/'+f,f)
writeFileSync(join(stage,'package.json'),'{"private":true,"type":"module"}\n')
// Ship only the client files that dist/index.html actually loads.
const index=readFileSync('dist/index.html','utf8')
const local=[...index.matchAll(/(?:src|href)="(\/[^"]*)"/g)].map(m=>m[1])
if(local.some(p=>!p.startsWith('/assets/')))throw Error('dist/index.html references a file outside assets: '+local.join(' '))
const assets=[...new Set([...index.matchAll(/\/assets\/([\w.-]+)/g)].map(m=>m[1]))]
if(!assets.length)throw Error('dist/index.html loads no assets')
// A file in dist/assets that index.html does not load would be shipped silently or missed silently: stop instead.
const built=readdirSync('dist/assets')
const unused=built.filter(f=>!assets.includes(f))
if(unused.length)throw Error('dist/assets has files that dist/index.html does not load: '+unused.join(', '))
for(const f of assets)if(!built.includes(f))throw Error('dist/index.html loads a missing file: '+f)
copy('dist/index.html')
for(const f of assets)copy('dist/assets/'+f)
execFileSync(join(system,'tar.exe'),['-a','-cf',archive,'-C',stage,'.'],{windowsHide:true})
const hash=createHash('sha256').update(readFileSync(archive)).digest('hex')
console.log(archive,hash)
