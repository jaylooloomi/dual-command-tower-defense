import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {constants as osConstants,setPriority,tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,statSync,writeFileSync} from 'node:fs'
import {chromium} from 'playwright'

// Runs on GitHub's Windows runners only: it starts the packaged server on port 5186, which a local PC may not have free.
// Browser settings follow e2e.mjs on CI: software WebGL, the GPU process at lower priority, and a frame every 5 s.
assert(process.env.GITHUB_ACTIONS==='true'&&process.platform==='win32','Windows CI only')
const archive=resolve(process.env.PACK_OUT||'DualCommand-Windows-x64.zip')
const out=process.env.OUTPUT_DIR||'test-results'
mkdirSync(out,{recursive:true})
const cwd=mkdtempSync(join(tmpdir(),'Dual Command 試玩-'))
const system=join(process.env.SystemRoot,'System32')
// tar.exe reads arguments in the ANSI code page, so the Chinese folder name is passed as the working directory instead.
execFileSync(join(system,'tar.exe'),['-xf',archive],{cwd,windowsHide:true})

// The package must contain only what the game needs.
assert.deepEqual(readdirSync(join(cwd,'node_modules')).sort(),['ws','zod'])
const files=readdirSync(cwd,{recursive:true})
const forbidden=/(^|[\\/])(\.env|\.git|capture\.mjs|router\.ts|evidence|test-results|PLAYTEST|review\.html|glacier\.webp|ridge\.webp|combat\.wav|phaser|eventemitter3)/i
assert.deepEqual(files.filter(f=>forbidden.test(f)),[])
assert(files.some(f=>/^dist[\\/]index\.html$/.test(f)))

const browser=await chromium.launch({channel:'msedge',args:['--use-angle=swiftshader-webgl','--enable-unsafe-swiftshader']})
// Use the player entry point without a system Node on PATH.
const server=spawn(join(system,'cmd.exe'),['/d','/c','Play.cmd'],{
 cwd,windowsHide:true,stdio:['ignore','pipe','pipe'],
 env:{Path:system,SystemRoot:process.env.SystemRoot,TEMP:tmpdir(),TMP:tmpdir(),TEST_SPEED:'6'}
})
let serverLog=''
server.stderr.on('data',d=>{serverLog+=d;process.stderr.write(d)})
const ready=new Promise((resolve,reject)=>{
 server.stdout.on('data',d=>{serverLog+=d;if(serverLog.split(/\r?\n/).includes('http://127.0.0.1:5186'))resolve()})
 server.once('exit',code=>reject(Error('Packaged server exited with code '+code+'\n'+serverLog)))
})
// The GPU process outranks the game server on a busy runner and starves it. Drop it to below normal, as e2e.mjs does.
async function lowerGpuPriority(){
 const cdp=await browser.newBrowserCDPSession()
 const {processInfo}=await cdp.send('SystemInfo.getProcessInfo')
 await cdp.detach()
 const gpu=processInfo.find(p=>p.type==='GPU')
 if(!gpu)throw Error('GPU process not found')
 setPriority(gpu.id,osConstants.priority.PRIORITY_BELOW_NORMAL)
}
// Waits poll on a timer, because requestAnimationFrame runs only every 5 s here.
const poll={polling:250,timeout:60000}
// Clicks or presses again when the server rejects a stale command (e2e.mjs does the same in CI).
async function retry(label,act,done){
 for(let attempt=1;;attempt++){
  await act()
  try{
   await done()
   return
  }catch(error){
   if(attempt>=3)throw Error(label+' did not take effect: '+error.message)
  }
 }
}
try{
 await ready
 // A second Play.cmd while the first is running must stop with the Chinese port message.
 const second=spawn(join(cwd,'node.exe'),['launch.mjs'],{
  cwd,windowsHide:true,stdio:['ignore','pipe','pipe'],
  env:{Path:system,SystemRoot:process.env.SystemRoot,TEMP:tmpdir(),TMP:tmpdir()}
 })
 let secondLog=''
 second.stdout.on('data',d=>secondLog+=d)
 second.stderr.on('data',d=>secondLog+=d)
 const [secondCode]=await once(second,'close')
 assert.equal(secondCode,1)
 assert.match(secondLog,/5186 埠已被其他程式占用/)
 const errors=[]
 const context=await browser.newContext({viewport:{width:1440,height:900}})
 context.setDefaultTimeout(60000)
 await context.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//,r=>r.abort())
 await context.addInitScript(gap=>{
  const draw=window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame=fn=>setTimeout(()=>draw(fn),gap)
 },5000)
 // Record the speed the server announces, and count the snapshots it sends (one per tick).
 await context.addInitScript(()=>{
  const Socket=window.WebSocket
  window.__speed=null
  window.__snapshots=0
  window.WebSocket=class extends Socket{
   constructor(...args){
    super(...args)
    this.addEventListener('message',e=>{
     try{
      const m=JSON.parse(e.data)
      if(m.speed!==undefined)window.__speed=m.speed
      else {window.__snapshots++;window.__state=m}
     }catch{}
    })
   }
  }
 })
 context.on('page',page=>page.on('pageerror',e=>errors.push(e.message)))
 const home=await context.newPage()
 await home.goto(pathToFileURL(join(cwd,'START.html')).href)
 const opening=context.waitForEvent('page')
 await home.getByText('一般遊玩',{exact:true}).click()
 const game=await opening
 await lowerGpuPriority()
 await game.waitForFunction(()=>document.querySelector('#net')?.textContent.includes('已連線'),null,poll)
 assert.equal(await game.textContent('#status'),'規則備援')
 assert.equal(await game.evaluate(()=>window.__speed),1)

 const matches=[]
 for(const map of ['ice','ridge']){
  if(matches.length){
   await game.click('#debrief-switch')
   await game.locator('#briefing').waitFor()
  }
  await game.click(`[data-map="${map}"]`)
  await game.locator(`[data-map="${map}"][aria-pressed="true"]`).waitFor()
  await game.click('#start')
  await game.waitForSelector('#skip')
  await game.waitForFunction(ridge=>window.__state?.phase==='playing'&&window.__state.ridge===ridge,map==='ridge',poll)
  assert.match(await game.textContent('#money'),/180/)
  await retry('build on slot 1',()=>game.keyboard.press('1'),()=>game.waitForFunction(()=>window.__state.towers.length===1&&window.__state.money===120,null,poll))
  await retry('走上路',()=>game.locator('#quick').getByRole('button',{name:'走上路',exact:true}).click(),()=>game.waitForFunction(()=>window.__state.last?.lane==='upper',null,poll))
  const firstUpper=await game.evaluate(()=>window.__state.last)
  const before=await game.evaluate(()=>window.__snapshots)
  const started=Date.now()
  await game.waitForTimeout(5000)
  const rate=(await game.evaluate(()=>window.__snapshots)-before)/((Date.now()-started)/1000)
  assert(rate>=12&&rate<=25,'snapshot rate '+rate.toFixed(1)+' per second')
  await game.screenshot({path:join(out,map+'-play.png')})
  // Keep one tower and let the match reach its natural result at normal speed.
  await game.locator('#debrief .debrief-card').waitFor({timeout:480000})
  const {phase,tick,hp,wave,ridge}=await game.evaluate(()=>window.__state)
  assert(['lost','won'].includes(phase))
  assert.equal(ridge,map==='ridge')
  await game.screenshot({path:join(out,map+'-end.png')})
  const match={map,phase,tick,hp,wave,firstUpper,money:'180 → 120',snapshotsPerSecond:Number(rate.toFixed(1))}
  matches.push(match)
  console.log(match)
 }

 assert.deepEqual(errors,[])
 const size=statSync(archive).size
 const report={
  date:new Date().toISOString(),
  zip:{bytes:size,mb:Number((size/1048576).toFixed(2)),sha256:createHash('sha256').update(readFileSync(archive)).digest('hex')},
  browser:browser.version(),
  runtime:execFileSync(join(cwd,'node.exe'),['-v'],{encoding:'utf8'}).trim(),
  matches,duplicateLaunchRejected:true,
  speed:await game.evaluate(()=>window.__speed),mode:await game.textContent('#status'),
  pageErrors:errors.length
 }
 writeFileSync(join(out,'package-check.json'),JSON.stringify(report,null,2))
 console.log('ZIP 大小：'+report.zip.mb+' MB ('+size+' bytes)')
 console.log(report)
}finally{
 writeFileSync(join(out,'launcher.log'),serverLog)
 if(server.exitCode===null)execFileSync(join(system,'taskkill.exe'),['/PID',String(server.pid),'/T','/F'],{windowsHide:true})
 await browser.close()
}
