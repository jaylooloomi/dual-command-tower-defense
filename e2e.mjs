import {chromium} from 'playwright'
import {mkdirSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import os from 'node:os'
import {pads} from './geometry.ts'
import {slowFrames} from './slow-frames.mjs'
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
 let page=await browser.newPage({viewport,isMobile:mobile,hasTouch:mobile})
 await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//,r=>r.abort())
 // Without a GPU, drawing takes all the CPU and the game server starves, so CI draws a frame every 5 s.
 if(slow)await page.addInitScript(slowFrames,5000)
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
 // Draw n frames at full speed so the camera or scene settles. Without a GPU this is CPU-heavy, so use it only where there is no time pressure.
 const drawFrames=async n=>{
  if(!slow){await page.waitForTimeout(1500);return}
  const before=await page.evaluate(()=>window.framesRun)
  await page.evaluate(n=>{window.fastFrames=n},n)
  await page.waitForFunction(([b,n])=>window.framesRun>=b+n,[before,n],{timeout:T(120000)})
 }
 try{
  await page.goto(base,{timeout:30000})
  if(slow&&process.platform==='win32')await lowerGpuPriority()
  await wait(()=>s?.phase==='ready',T(15000))
  await page.locator('canvas').waitFor()
  await page.waitForTimeout(450)
  // Volume slider: the value survives a reload, the SFX button brings back the volume from before muting, and after a pointer drag the slider lets go of focus so M works.
  const readVolume=()=>page.$eval('#volume',el=>el.value)
  const sfxText=()=>page.locator('#sfx-toggle').innerText()
  await page.locator('#volume').fill('30')
  assert.equal(await readVolume(),'30')
  await page.reload({timeout:30000})
  await wait(()=>s?.phase==='ready',T(15000))
  await page.locator('canvas').waitFor()
  await page.waitForTimeout(450)
  assert.equal(await readVolume(),'30')
  log('volume kept after reload',{volume:'30'})
  await page.locator('#volume').fill('0')
  assert.equal(await sfxText(),'音效 關')
  await action('#sfx-toggle')
  assert.equal(await readVolume(),'30')
  assert.equal(await sfxText(),'音效 開')
  log('button restores volume',{volume:'30'})
  const volBox=await page.locator('#volume').boundingBox()
  await action('#volume',{position:{x:volBox.width*0.6,y:volBox.height/2}})
  const dragged=await readVolume()
  assert(Number(dragged)>0&&Number(dragged)<100,'pointer should set a mid value, got '+dragged)
  assert.notEqual(await page.evaluate(()=>document.activeElement?.id),'volume')
  await page.keyboard.press('m')
  assert.equal(await readVolume(),'0')
  assert.equal(await sfxText(),'音效 關')
  await page.keyboard.press('m')
  assert.equal(await readVolume(),dragged)
  assert.equal(await sfxText(),'音效 開')
  log('mute keys after drag',{volume:dragged})
  const volumeWidth=await page.evaluate(()=>document.documentElement.scrollWidth)
  assert(volumeWidth<=(mobile?390:1440),'horizontal scroll with the volume slider: '+volumeWidth)
  await screenshot('volume')
  await action('#start')
  await wait(()=>s.phase==='playing')
  assert.equal(s.plan.lane,'lower')
  log('autonomous plan',{plan:s.plan})
  if(!mobile){
   // Before the first tower is placed the first batch cannot release, so the scene is still and safe to shoot.
   for(const cam of ['tactical','top','cinematic']){
    await page.click(`[data-cam="${cam}"]`)
    await drawFrames(8)
    await screenshot('cam-'+cam)
   }
   await page.click('[data-cam="tactical"]')
   await drawFrames(8)
  }
  await wait(()=>s.tick>=110)
  assert(!s.last)
  log('tutorial waited for tower')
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
   // A second tab takes the same seat. The first tab must hand over, stop reconnecting, and send nothing.
   const first=page,room2=s.roomId,towers=s.towers.length,seat=await page.evaluate(()=>sessionStorage.seat)
   const tab2=await browser.newPage({viewport,isMobile:mobile,hasTouch:mobile})
   await tab2.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//,r=>r.abort())
   await tab2.addInitScript(key=>{if(!sessionStorage.seat)sessionStorage.seat=key},seat)
   tab2.on('pageerror',e=>{result.errors.push(e.message);console.error(e.message)})
   let tab2Seen=false
   tab2.on('websocket',ws=>{
    if(!ws.url().endsWith('/play'))return
    ws.on('framereceived',({payload})=>{const data=JSON.parse(payload);if(data.phase){s=data;tab2Seen=true}})
   })
   await tab2.goto(base,{timeout:30000})
   await wait(()=>tab2Seen,T(10000))
   assert.equal(s.roomId,room2)
   await first.locator('#handover').waitFor({state:'visible'})
   assert.equal(await first.locator('#net').innerText(),'已移交')
   assert.equal(await first.locator('#status').innerText(),'已移交')
   const reconnects=connections
   await first.waitForTimeout(3000)
   assert.equal(connections,reconnects,'the handed-over tab must not reconnect')
   assert.equal(await first.locator('#net').innerText(),'已移交')
   log('handed over',{reconnects})
   assert.equal(s.roomId,room2);assert.equal(s.towers.length,towers)
   const tickAfter=s.tick
   await wait(()=>s.tick>tickAfter+5,T(10000))
   log('second tab keeps the room',{roomId:s.roomId,towers:s.towers.length})
   // A click on the old tab must not reach the server: the second tab's manual flag stays false.
   const errorsBefore=result.errors.length
   await first.evaluate(()=>document.querySelector('#take').click())
   await first.waitForTimeout(1000)
   assert(!s.manual,'the handed-over tab must not send takeover')
   assert.equal(result.errors.length,errorsBefore,'the handed-over tab must not raise errors')
   await first.evaluate(()=>{document.activeElement.blur();scrollTo(0,0)})
   await first.screenshot({path:evidence+'/handover.png'})
   await first.setViewportSize({width:1440,height:900})
   await first.screenshot({path:evidence+'/handover-desktop.png'})
   await first.setViewportSize(viewport)
   // Commands from the second tab go through clickUntil. "少放" is a chat command, so the tower count must not change.
   page=tab2
   const seq0=s.seq
   const said=()=>s.events.some(e=>e.event==='player.utterance'&&e.seq>seq0)
   await clickUntil('say on second tab',()=>action('#quick button:nth-child(3)'),()=>action('#quick button:nth-child(3)'),said)
   page=first
   assert.equal(s.towers.length,towers)
   log('second tab sends commands',{towers:s.towers.length})
   await tab2.close()
  }else{
   await build(1,'blast')
   await wait(()=>s.money>=70,T(16000))
   await build(2,'slow')
   await screenshot('play')
   // Hold Upgrade on tower 1, press 2 (selects tower 2) and release: no tower may be upgraded.
   await wait(()=>s.money>=60,T(30000))
   await pad(0)
   const moneyBefore=s.money
   const box=await page.locator('#upgrade').boundingBox()
   await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
   await page.mouse.down()
   await page.keyboard.press('2')
   await page.mouse.up()
   const tickBefore=s.tick
   await wait(()=>s.tick>=tickBefore+20)
   assert.equal(s.towers.length,3)
   assert(s.towers.every(t=>t.level===1),'a held Upgrade must not upgrade the tower selected by the key press')
   assert(s.money>=moneyBefore,'money must not drop after a cancelled upgrade')
   await page.keyboard.press('Escape')
   log('held upgrade survived tower switch',{moneyBefore,money:s.money})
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
   const prior=s.roomId
   await action('#replay')
   await wait(()=>prior!==s.roomId&&s.phase==='playing'&&s.wave===1&&!s.towers.length)
   log('replay')
   // The slider was used above; the number key must still reach the game on an empty board
   await page.keyboard.press('1')
   await wait(()=>s.towers.some(t=>t.slot===0))
   log('key 1 selects a pad after volume use',{slot:0})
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


