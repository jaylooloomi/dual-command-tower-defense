import {chromium} from 'playwright'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import os from 'node:os'
import {pads} from './geometry.ts'
const base=process.env.GAME_URL||'http://127.0.0.1:5189'
const evidence=process.env.OUTPUT_DIR||'test-results'
mkdirSync(evidence,{recursive:true})
// GitHub runners have no GPU; CI (CI=true) gets software WebGL. Local runs keep the default GPU path.
const args=process.env.CI?['--use-angle=swiftshader-webgl','--enable-unsafe-swiftshader']:[]
// CI runners are much slower, so waits are longer there.
const slow=!!process.env.CI
const T=ms=>slow?ms*3:ms
// On Windows CI the browser's GPU process outranks the game server and starves it. Drop it to the server's priority.
async function lowerGpuPriority(){
 const cdp=await browser.newBrowserCDPSession()
 const {processInfo}=await cdp.send('SystemInfo.getProcessInfo')
 await cdp.detach()
 const gpu=processInfo.find(p=>p.type==='GPU')
 if(!gpu)throw Error('GPU process not found')
 os.setPriority(gpu.id,os.constants.priority.PRIORITY_BELOW_NORMAL)
}
const browser=await chromium.launch({channel:process.platform==='win32'?'msedge':undefined,args})
const result={date:new Date().toISOString(),base,browser:browser.version(),tests:[],errors:[]}
const save=()=>writeFileSync(evidence+'/e2e.json',JSON.stringify(result,null,2))
async function run(mobile){
 const viewport=mobile?{width:390,height:844}:{width:1440,height:900}
 const name=mobile?'mobile':'desktop'
 const page=await browser.newPage({viewport,isMobile:mobile,hasTouch:mobile})
 await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//,r=>r.abort())
 // Without a GPU, drawing takes all the CPU and the game server starves, so CI draws a frame every 5 s,
 // unless drawFrames(n) asks for n frames at full speed. window.framesRun counts the frames the game actually drew.
 if(slow)await page.addInitScript(gap=>{
  const draw=window.requestAnimationFrame.bind(window)
  window.fastFrames=0
  window.framesRun=0
  window.requestAnimationFrame=fn=>{
   const frame=t=>{window.framesRun++;fn(t)}
   if(window.fastFrames>0){window.fastFrames--;return draw(frame)}
   return setTimeout(()=>draw(frame),gap)
  }
 },5000)
 page.setDefaultTimeout(slow?30000:6000)
 let s,connections=0
 const observed=new Set()
 const rows=[]
 result.tests.push({name,viewport,rows})
 const log=(test,info={})=>{
  const row={test,tick:s?.tick,wave:s?.wave,...info}
  rows.push(row);console.log(name,JSON.stringify(row));save()
 }
 await page.addInitScript(()=>{
  window.samples=[]
 let start=0,old=''
 new MutationObserver(()=>{
  if(start&&document.querySelector('#money')?.textContent!==old){
   const t=start;start=0
   requestAnimationFrame(()=>window.samples.push(Math.round(performance.now()-t)))
  }
 }).observe(document,{subtree:true,childList:true,characterData:true})
 const WS=window.WebSocket
  window.WebSocket=class extends WS{
   send(msg){
    if(this.url.endsWith('/play')&&['build','upgrade'].includes(JSON.parse(msg).type)){
      start=performance.now()
      old=document.querySelector('#money')?.textContent
    }
    return super.send(msg)
   }
   constructor(...args){super(...args);if(this.url.endsWith('/play'))window.testSocket=this}
  }
 })
 page.on('pageerror',e=>{result.errors.push(e.message);console.error(e.message)})
 page.on('websocket',ws=>{
  if(!ws.url().endsWith('/play'))return
  connections++
  ws.on('framereceived',({payload})=>{
   const data=JSON.parse(payload)
   if(!data.phase)return
   s=data
   if(!observed.has(s.wave)&&s.phase==='playing'){
    observed.add(s.wave);log('wave',{hp:s.hp,money:s.money,kills:s.kills})
   }
  })
 })
 const wait=async(fn,ms=T(5000))=>{
  const started=Date.now(),tick0=s?.tick??0
  const until=started+ms
  while(!fn()){
   if(Date.now()>until){
    const ticksPerSecond=+(((s?.tick??0)-tick0)/((Date.now()-started)/1000)).toFixed(1)
    throw Error('Timeout '+fn+' '+JSON.stringify({wave:s?.wave,money:s?.money,kills:s?.kills,hp:s?.hp,tick:s?.tick,ticksPerSecond,phase:s?.phase,plan:s?.plan,towers:s?.towers,events:s?.events}))
   }
   await page.waitForTimeout(20)
  }
 }
 const action=async(sel,opt={})=>page.locator(sel)[mobile?'tap':'click'](opt)
   const hint=()=>page.locator('#hint').innerText()
   const until=async(fn,ms=T(5000))=>{
    const end=Date.now()+ms
    while(!(await fn())){
     if(Date.now()>end)throw Error('Timeout hint '+await hint())
     await page.waitForTimeout(50)
    }
   }
 // Draws n frames before returning. The game moves at most 0.05 s per frame, so a screenshot or camera check
 // needs real frames. Locally it only waits.
 const drawFrames=async n=>{
  if(!slow)return page.waitForTimeout(1500)
  const from=await page.evaluate(()=>window.framesRun)
  await page.evaluate(n=>{window.fastFrames=n},n)
  await page.waitForFunction(([from,n])=>window.framesRun>=from+n,[from,n],{timeout:T(120000),polling:100})
 }
 // Clicks, then waits for the result. In CI only, a click the server rejected as expired or stale is clicked again (up to 3 times).
 const RETRYABLE=['指令已過期','局面已更新']
 const clickUntil=async(label,first,again,done)=>{
  let click=first
  for(let attempt=0;;attempt++){
   const seq=s.seq
   await click()
   // Only rejections recorded after this click count.
   const until=Date.now()+T(5000)
   let rejected=null
   while(!done()){
    const fresh=s.events.filter(ev=>ev.kind==='拒絕'&&ev.seq>seq).map(ev=>ev.text)
    if(fresh.length){rejected=fresh;break}
    if(Date.now()>until)break
    await page.waitForTimeout(20)
   }
   if(done())return
   if(!rejected){await wait(done);return}
   const retryable=rejected.every(r=>RETRYABLE.includes(r))
   if(!slow||!retryable||attempt>=3)throw Error(label+' rejected: '+rejected.join(', '))
   log('retry',{label,attempt:attempt+1,rejected})
   click=again
  }
 }
 // Hold the button down while a new game state redraws the page, then let go. The click must still count.
 const holdWhileRedrawing=async sel=>{
  const box=await page.locator(sel).boundingBox()
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
  await page.mouse.down()
  await page.evaluate(state=>window.testSocket.onmessage({data:JSON.stringify(state)}),{...s,power:s.power==='upper'?'lower':'upper'})
  await page.mouse.up()
 }
 const pad=async i=>{
  const pt=await page.evaluate(slot=>window.__stationProjectPad?.(slot),i)
  if(pt)return action('canvas',{position:pt})
  const box=await page.locator('canvas').boundingBox()
  await action('canvas',{position:{x:box.width*pads[i].x/1000,y:box.height*pads[i].y/640}})
 }
 const build=async(i,type)=>{
  await clickUntil('build '+i,async()=>{await action('#'+type);await pad(i)},()=>pad(i),()=>s.towers.some(t=>t.slot===i&&t.type===type))
  log('build',{slot:i,type})
 }
 const screenshot=async id=>page.screenshot({path:evidence+'/'+name+'-'+id+'.png'})
 try{
  await page.goto(mobile?base:base+'/?playtest',{timeout:30000})
  if(slow&&process.platform==='win32')await lowerGpuPriority()
  await wait(()=>s?.phase==='ready',T(15000))
  await page.locator('canvas').waitFor()
  await page.waitForTimeout(450)
  await action('#start')
  await wait(()=>s.phase==='playing')
  assert.equal(s.plan.lane,'lower')
  log('autonomous plan',{plan:s.plan})
  await wait(()=>s.tick>=110)
  assert(!s.last)
  log('tutorial waited for tower')
  // Keyboard range preview, reduced motion, and a reload happen before the first tower: the first batch is still held.
  if(!mobile){
    // Shift+5 previews the range of the picked type on an empty pad: no money spent, no tower added, hint says so.
    const money=s.money,towers=s.towers.length
    await page.keyboard.press('Shift+Digit5')
    await until(async()=>(await hint()).includes('射程'))
    assert(s.money>=money&&s.towers.length===towers,'range preview must not build')
    await drawFrames(3)
    log('range preview',{slot:5,money,towers,hint:await hint()})
    await screenshot('range-preview')
    await page.keyboard.press('Escape')
    await until(async()=>!(await hint()).includes('射程'))
    log('range preview cancelled',{hint:await hint()})
    // Reduced motion: the toolbar switch stores the choice, and it survives a reload.
    await action('#motion-toggle')
    assert.equal(await page.evaluate(()=>localStorage.motion),'low')
    await drawFrames(3)
    await screenshot('motion-low')
    // With motion reduced a camera switch lands in its new place on the next frame, with no easing.
    // Every pad as a fraction of the canvas, so a layout change does not look like camera movement.
    // One pad alone can land near the same spot from both views, so all eight are compared.
    const padFractions=()=>page.evaluate(()=>{
     const r=document.querySelector('canvas').getBoundingClientRect()
     return [0,1,2,3,4,5,6,7].map(i=>{const p=window.__stationProjectPad(i);return {x:p.x/r.width,y:p.y/r.height}})
    })
    const farthest=(a,b)=>Math.max(...a.map((p,i)=>Math.max(Math.abs(p.x-b[i].x),Math.abs(p.y-b[i].y))))
    const tactical=await padFractions()
    await action('[data-cam="top"]')
    await drawFrames(1)
    const quick=await padFractions()
    await drawFrames(3)
    const settled=await padFractions()
    assert(farthest(quick,tactical)>0.02,'top camera did not move the view')
    assert(farthest(quick,settled)<0.01,'camera eased instead of jumping')
    const moved=farthest(quick,tactical)
    log('camera jumped in one frame',{movedFraction:moved})
    await action('[data-cam="tactical"]')
    s=undefined
    await page.reload({timeout:30000})
    await wait(()=>s?.phase==='playing',T(15000))
    assert.equal(await page.evaluate(()=>localStorage.motion),'low')
    assert.equal((await page.locator('#motion-toggle').innerText()).trim(),'動態 關')
    await action('#motion-toggle')
    assert.equal(await page.evaluate(()=>localStorage.motion),'full')
    log('motion switch kept across reload')
  }
  if(mobile)await action('#skip')
  else await build(0,'gun')
  await wait(()=>s.last)
  const status=await page.locator('#status').innerText()
  log('agent status',{status})
  assert(status.includes('備援'))
  assert.equal(s.last.lane,'lower')
  log('autonomous release',{last:s.last,enemies:s.enemies.length})
  if(mobile){
   await build(0,'slow')
   assert.equal(s.plan.batchSize,5)
   log('tower changed plan',{plan:s.plan})
   await page.fill('#msg','上路少放')
   await page.press('#msg','Enter')
   await wait(()=>s.plan?.lane==='upper'&&s.plan.batchSize===2)
   log('player changed plan',{plan:s.plan})
   await wait(()=>s.last?.lane==='upper'&&s.last.batchSize===2)
   log('second batch confirmed',{last:s.last})
   await page.evaluate(()=>{document.activeElement.blur();scrollTo(0,0)})
   await screenshot('play')
   const sizes=await page.evaluate(()=>({width:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight}))
   log('layout',sizes)
   assert(sizes.width<=390)
   await action('#take');await wait(()=>s.manual&&!s.plan)
   log('takeover')
   await action('#take');await wait(()=>!s.manual&&s.plan)
   log('restored')
   const room=s.roomId,before=s.tick
   await page.evaluate(()=>window.testSocket.close())
   await wait(()=>connections>=2&&s.tick>before+5,T(10000))
   assert.equal(s.roomId,room);assert.equal(s.towers.length,1)
   log('resumed',{connections,before})
   const send=async cmd=>page.evaluate(c=>window.testSocket.send(JSON.stringify(c)),cmd)
   const expired={type:'say',text:'少放',commandId:'e2e',roomId:room,basedOnSeq:s.seq,expiresAtTick:s.tick}
   for(const [pattern,cmd] of [['過期',expired],['重複',expired],['先接管',{...expired,type:'plan_release',text:undefined,commandId:'forbidden',executeAtTick:s.tick+30,expiresAtTick:s.tick+120,lane:'lower',waveId:s.wave,batchSize:1}]]){
    await send(cmd)
    await wait(()=>s.events.some(e=>e.kind==='拒絕'&&e.text.includes(pattern)))
    log('rejected',{pattern})
   }
   await screenshot('reject')
   await action('#power')
   await wait(()=>s.power==='lower')
   log('power',{lane:s.power})
   await action('#voice')
   await action('#voice')
   log('TTS toggled twice (audio unverified)')
  }else{
   await build(1,'blast')
   await wait(()=>s.money>=70,T(16000))
   await build(2,'slow')
   await screenshot('play')
   for(const level of [2,3])for(const slot of [0,1,2]){
    await wait(()=>s.money>=60*(level-1),T(30000))
    await pad(slot)
    const done=()=>s.towers.some(t=>t.slot===slot&&t.level===level)
    const held=level===2&&slot===0
    await clickUntil('upgrade '+slot+' lv'+level,held?()=>holdWhileRedrawing('#upgrade'):()=>action('#upgrade'),()=>action('#upgrade'),done)
    log('upgrade',{slot,level,held})
   }
   await wait(()=>s.phase!=='playing',180000)
   await screenshot('end')
   log('settlement',{phase:s.phase,hp:s.hp,kills:s.kills,seconds:s.tick/20})
   assert.equal(s.phase,'won')
   assert.equal(observed.size,5)
   // Export the local playtest log; the last session is this match (a reload opens a new entry for the same match).
   const [download]=await Promise.all([page.waitForEvent('download'),action('#playtest-export')])
   const file=evidence+'/playtest.json'
   await download.saveAs(file)
   const text=readFileSync(file,'utf8')
   const last=JSON.parse(text).at(-1)
   assert.equal(last.ended,true)
   assert.equal(last.phase,'won')
   assert.equal(last.wave,5)
   assert.equal(last.built,true)
   assert.equal(last.automated,true)
   assert.doesNotMatch(text,/少放|上路|下路|班長|走上路|走下路/)
   log('playtest export',{sessions:JSON.parse(text).length,last:{phase:last.phase,wave:last.wave,inputs:last.inputs}})
   // Back to the briefing from the settlement; the picker keeps the map we just played
   await action('#debrief-switch')
   await wait(()=>s.phase==='ready')
   await page.locator('#briefing').waitFor()
   assert.equal(await page.locator('[data-map="ice"][aria-pressed="true"]').count(),1)
   log('switch map from settlement',{phase:s.phase})
  }
  const samples=await page.evaluate(()=>window.samples)
  log('send to resource display mutation + animation frame (ms)',{samples,p95:[...samples].sort((a,b)=>a-b)[Math.ceil(samples.length*.95)-1]})
 }catch(e){await screenshot('failure').catch(()=>{});throw e}
 finally{await page.close()}
}
// 暮光裂谷: pick the map, start, build one tower, release the first batch, reload and stay on the same map.
async function twilight(mobile){
 const viewport=mobile?{width:390,height:844}:{width:1440,height:900}
 const name=mobile?'mobile':'desktop'
 const page=await browser.newPage({viewport,isMobile:mobile,hasTouch:mobile})
 await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//,r=>r.abort())
 if(slow)await page.addInitScript(gap=>{
  const draw=window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame=fn=>setTimeout(()=>draw(fn),gap)
 },1500)
 page.setDefaultTimeout(slow?30000:6000)
 let s
 const rows=[]
 result.tests.push({name:'ridge-'+name,viewport,rows})
 const log=(test,info={})=>{
  const row={test,tick:s?.tick,wave:s?.wave,...info}
  rows.push(row);console.log('ridge-'+name,JSON.stringify(row));save()
 }
 page.on('pageerror',e=>{result.errors.push(e.message);console.error(e.message)})
 page.on('websocket',ws=>{
  if(!ws.url().endsWith('/play'))return
  ws.on('framereceived',({payload})=>{
   const data=JSON.parse(payload)
   if(data.phase)s=data
  })
 })
 const wait=async(fn,ms=T(5000))=>{
  const until=Date.now()+ms
  while(!fn()){
   if(Date.now()>until)throw Error('Timeout '+fn+' '+JSON.stringify([s?.phase,s?.tick,s?.towers]))
   await page.waitForTimeout(20)
  }
 }
 const action=async(sel,opt={})=>page.locator(sel)[mobile?'tap':'click'](opt)
 const pad=async i=>{
  const pt=await page.evaluate(slot=>window.__stationProjectPad?.(slot),i)
  assert(pt,'pad projection missing')
  await action('canvas',{position:pt})
 }
 const label=()=>page.locator('canvas').getAttribute('aria-label')
 const screenshot=async id=>page.screenshot({path:evidence+'/'+name+'-'+id+'.png'})
 try{
  await page.goto(base,{timeout:30000})
  await wait(()=>s?.phase==='ready',T(15000))
  await page.locator('canvas').waitFor()
  await action('[data-map="ridge"]')
  await page.locator('[data-map="ridge"][aria-pressed="true"]').waitFor()
  assert.match(await label(),/暮光裂谷/)
  log('picked ridge',{label:await label()})
  if(mobile){
   await page.evaluate(()=>document.activeElement?.blur())
   await page.waitForTimeout(T(450))
   await screenshot('briefing')
   const sizes=await page.evaluate(()=>({width:document.documentElement.scrollWidth}))
   log('briefing layout',sizes)
   assert(sizes.width<=390)
  }else{
   // Four switches must leave exactly one canvas, and the last pick still wins.
   for(let i=0;i<4;i++)await action(`[data-map="${i%2?'ice':'ridge'}"]`)
   await action('[data-map="ridge"]')
   assert.equal(await page.locator('canvas').count(),1)
   assert.match(await label(),/暮光裂谷/)
   log('ten switches left one canvas',{canvases:await page.locator('canvas').count()})
  }
  await action('#start')
  await wait(()=>s.phase==='playing')
  assert.equal(s.ridge,true)
  log('started on ridge',{ridge:s.ridge,plan:s.plan})
  await action('#gun')
  await pad(2)
  await wait(()=>s.towers.some(t=>t.slot===2))
  log('build',{slot:2,type:'gun'})
  await wait(()=>s.last,T(20000))
  assert.equal(s.last.lane,'lower')
  log('first batch',{last:s.last})
  if(mobile){
   await page.evaluate(()=>{document.activeElement?.blur();scrollTo(0,0)})
   await screenshot('play')
   const sizes=await page.evaluate(()=>({width:document.documentElement.scrollWidth}))
   log('play layout',sizes)
   assert(sizes.width<=390)
  }else{
   for(const preset of ['tactical','top','cinematic']){
    await action(`[data-cam="${preset}"]`)
    await page.waitForTimeout(T(2500))
    await screenshot('camera-'+preset)
   }
   s=undefined
   await page.reload({timeout:30000})
   await wait(()=>s?.phase==='playing'&&s.ridge===true,T(15000))
   await page.locator('canvas').waitFor()
   assert.match(await label(),/暮光裂谷/)
   assert.equal(await page.locator('[data-map]').first().isVisible(),false)
   log('reload kept ridge',{ridge:s.ridge,label:await label()})
  }
 }catch(e){await screenshot('failure').catch(()=>{});throw e}
 finally{await page.close()}
}
try{
 for(const mobile of [false,true]){
  try{await run(mobile)}catch(e){console.error(e);result.errors.push((mobile?'mobile':'desktop')+': '+e.message)}
 }
 for(const mobile of [false,true]){
  try{await twilight(mobile)}catch(e){console.error(e);result.errors.push('ridge-'+(mobile?'mobile':'desktop')+': '+e.message)}
 }
 result.pass=!result.errors.length
 if(!result.pass)process.exitCode=1
}finally{save();await browser.close()}


