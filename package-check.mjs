import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,statSync,writeFileSync} from 'node:fs'
import {chromium} from 'playwright'

// Runs on GitHub's Windows runners only: it starts the packaged server on port 5186, which a local PC may not have free.
// Browser settings and waits follow e2e.mjs on CI: software WebGL and a slower frame rate.
const archive=resolve(process.env.PACK_OUT||'DualCommand-Windows-x64.zip')
const out=process.env.OUTPUT_DIR||'test-results'
mkdirSync(out,{recursive:true})
const cwd=mkdtempSync(join(tmpdir(),'Dual Command 試玩-'))
const system=join(process.env.SystemRoot,'System32')
execFileSync(join(system,'tar.exe'),['-xf',archive,'-C',cwd],{windowsHide:true})

// The package must contain only what the game needs.
assert.deepEqual(readdirSync(join(cwd,'node_modules')).sort(),['ws','zod'])
const files=readdirSync(cwd,{recursive:true})
const forbidden=/(^|[\\/])(\.env|\.git|router\.ts|evidence|test-results|PLAYTEST|review\.html|glacier\.webp|ridge\.webp|combat\.wav|phaser|eventemitter3)/i
assert.deepEqual(files.filter(f=>forbidden.test(f)),[])
assert(files.some(f=>/^dist[\\/]index\.html$/.test(f)))

const browser=await chromium.launch({channel:'msedge',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
// Environment values that would switch on the AI agent or speed up the game. The package must ignore them.
const server=spawn(join(cwd,'node.exe'),['launch.mjs'],{
 cwd,windowsHide:true,stdio:['ignore','pipe','pipe'],
 env:{Path:system,SystemRoot:process.env.SystemRoot,TEMP:tmpdir(),TMP:tmpdir(),GAME_AGENT:'Codex',TEST_SPEED:'6'}
})
let serverLog=''
server.stderr.on('data',d=>{serverLog+=d;process.stderr.write(d)})
const ready=new Promise((resolve,reject)=>{
 server.stdout.on('data',d=>{serverLog+=d;if(String(d).includes('http://127.0.0.1:5186'))resolve()})
 server.once('exit',code=>reject(Error('Packaged server exited with code '+code+'\n'+serverLog)))
})
try{
 await ready
 const errors=[]
 const context=await browser.newContext({viewport:{width:1440,height:900}})
 context.setDefaultTimeout(60000)
 await context.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//,r=>r.abort())
 // Record the speed the server announces when the socket opens.
 await context.addInitScript(()=>{
  const Socket=window.WebSocket
  window.__speed=null
  window.WebSocket=class extends Socket{
   constructor(...args){
    super(...args)
    this.addEventListener('message',e=>{try{const m=JSON.parse(e.data);if(m.speed!==undefined)window.__speed=m.speed}catch{}})
   }
  }
 })
 context.on('page',page=>page.on('pageerror',e=>errors.push(e.message)))
 const home=await context.newPage()
 await home.goto(pathToFileURL(join(cwd,'START.html')).href)
 const opening=context.waitForEvent('page')
 await home.getByText('一般遊玩',{exact:true}).click()
 const game=await opening
 await game.waitForFunction(()=>document.querySelector('#net')?.textContent.includes('已連線'))
 assert.equal(await game.textContent('#status'),'規則備援')
 assert.equal(await game.evaluate(()=>window.__speed),1)

 await game.locator('[data-map="ridge"]').click()
 await game.locator('[data-map="ridge"][aria-pressed="true"]').waitFor()
 await game.click('#start')
 await game.waitForSelector('#skip')
 assert.match(await game.textContent('#money'),/180/)
 await game.keyboard.press('1')
 await game.waitForFunction(()=>document.querySelector('#money').textContent.includes('120'))

 await game.locator('#quick').getByRole('button',{name:'走上路',exact:true}).click()
 await game.waitForFunction(()=>document.querySelector('#last').textContent.includes('上路'))
 assert(!(await game.textContent('#last')).includes('下路'))
 await game.screenshot({path:join(out,'package-play.png')})

 assert.deepEqual(errors,[])
 const size=statSync(archive).size
 const report={
  date:new Date().toISOString(),
  zip:{bytes:size,mb:Number((size/1048576).toFixed(2)),sha256:createHash('sha256').update(readFileSync(archive)).digest('hex')},
  browser:browser.version(),
  runtime:execFileSync(join(cwd,'node.exe'),['-v'],{encoding:'utf8'}).trim(),
  map:'暮光裂谷',money:'180 → 120',lastBatch:await game.textContent('#last'),
  speed:await game.evaluate(()=>window.__speed),mode:await game.textContent('#status'),pageErrors:errors.length
 }
 writeFileSync(join(out,'package-check.json'),JSON.stringify(report,null,2))
 console.log('ZIP 大小：'+report.zip.mb+' MB ('+size+' bytes)')
 console.log(report)
}finally{
 if(server.exitCode===null)server.kill()
 await browser.close()
}
