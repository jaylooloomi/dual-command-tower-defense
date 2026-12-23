import {execFileSync} from 'node:child_process'
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join,resolve} from 'node:path'

if(process.platform!=='win32'||process.arch!=='x64'||!process.version.startsWith('v24.')){
 throw Error('Build with the signed Windows x64 release of Node 24')
}
const system=join(process.env.SystemRoot,'System32')
execFileSync(join(system,'WindowsPowerShell/v1.0/powershell.exe'),[
 '-NoProfile','-NonInteractive','-Command',
 '$s=Get-AuthenticodeSignature -LiteralPath $env:PACK_RUNTIME; if($s.Status -ne "Valid" -or $s.SignerCertificate.Subject -notmatch "OpenJS Foundation"){exit 1}'
],{env:{...process.env,PACK_RUNTIME:process.execPath},windowsHide:true})

mkdirSync('test-results',{recursive:true})
const license='test-results/node-'+process.version+'-LICENSE'
if(!existsSync(license)){
 const response=await fetch('https://raw.githubusercontent.com/nodejs/node/'+process.version+'/LICENSE',{signal:AbortSignal.timeout(30000)})
 if(!response.ok)throw Error('Unable to retrieve runtime notices')
 writeFileSync(license,await response.text())
}
const notice=readFileSync(license,'utf8')
if(!notice.startsWith('Node.js is licensed')||notice.length<50000)throw Error('Incomplete Node notices')
const stage=mkdtempSync('test-results/windows-')
function copy(path,target=path){
 mkdirSync(join(stage,target,'..'),{recursive:true})
 copyFileSync(path,join(stage,target))
}
copy(process.execPath,'node.exe')
copy(license,'licenses/node.txt')
for(const dep of ['phaser','eventemitter3','ws','zod']){
 copy('node_modules/'+dep+(dep==='phaser'?'/LICENSE.md':'/LICENSE'),'licenses/'+dep+'.txt')
}
for(const dep of ['ws','zod']){
 const path='node_modules/'+dep
 for(const file of readdirSync(path,{recursive:true})){
  if(/(^|[\\/])src[\\/]/.test(file))continue
  if(/\.[cm]?js$|(^|[\\/])package\.json$/.test(file))copy(join(path,file))
 }
}
for(const f of ['room.ts','geometry.ts','session.ts','server.ts','PLAYTEST.pdf'])copy(f)
const instructions=readFileSync('PLAYTEST.md','utf8').split('## 版本回退演練')[0].replace('public/review.html','dist/review.html')
writeFileSync(join(stage,'PLAYTEST.md'),instructions)
for(const f of ['Play.cmd','launch.mjs','START.html'])copy('portable/'+f,f)
writeFileSync(join(stage,'package.json'),'{"private":true,"type":"module"}\n')
// Ship only the current client output and public game assets.
for(const f of ['index.html','review.html','glacier.webp','ridge.webp','combat.wav'])copy('dist/'+f)
for(const f of readdirSync('dist/assets'))if(/^index-[\w-]+\.(js|css)$/.test(f))copy('dist/assets/'+f)
const archive=resolve('DualCommand-Windows-x64.zip')
execFileSync(join(system,'tar.exe'),['-a','-cf',archive,'-C',stage,'.'],{windowsHide:true})
const hash=createHash('sha256').update(readFileSync(archive)).digest('hex')
console.log(archive,hash)
