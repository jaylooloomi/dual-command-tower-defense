import {chromium} from 'playwright'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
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
// Helpers shared by run() and twilight(). ctx reads the live page and game state through getters, so a
// page swap (second tab) or a new snapshot is seen by the next call.
function helpers(ctx){
 const {mobile,name,log}=ctx
 const page=()=>ctx.page
 const st=()=>ctx.s
 const wait=async(fn,ms=T(5000))=>{
  const started=Date.now(),tick0=st()?.tick??0
  const until=started+ms
  while(!fn()){
   if(Date.now()>until){
    const ticksPerSecond=+(((st()?.tick??0)-tick0)/((Date.now()-started)/1000)).toFixed(1)
    const g=st()
    throw Error('Timeout '+fn+' '+JSON.stringify({wave:g?.wave,money:g?.money,kills:g?.kills,hp:g?.hp,tick:g?.tick,ticksPerSecond,phase:g?.phase,plan:g?.plan,towers:g?.towers,events:g?.events}))
   }
   await page().waitForTimeout(20)
  }
 }
 const action=async(sel,opt={})=>page().locator(sel)[mobile?'tap':'click'](opt)
 // Clicks, then waits for the result. In CI only, a click the server rejected as expired or stale is clicked again (up to 3 times).
 const RETRYABLE=['指令已過期','局面已更新']
 const clickUntil=async(label,first,again,done)=>{
  let click=first
  for(let attempt=0;;attempt++){
   const seq=st().seq
   await click()
   // Only rejections recorded after this click count.
   const until=Date.now()+T(5000)
   let rejected=null
   while(!done()){
    const fresh=st().events.filter(ev=>ev.kind==='拒絕'&&ev.seq>seq).map(ev=>ev.text)
    if(fresh.length){rejected=fresh;break}
    if(Date.now()>until)break
    await page().waitForTimeout(20)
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
  const box=await page().locator(sel).boundingBox()
  await page().mouse.move(box.x+box.width/2,box.y+box.height/2)
  await page().mouse.down()
  await page().evaluate(state=>window.testSocket.onmessage({data:JSON.stringify(state)}),{...st(),power:st().power==='upper'?'lower':'upper'})
  await page().mouse.up()
 }
 const pad=async i=>{
  const pt=await page().evaluate(slot=>window.__stationProjectPad?.(slot),i)
  if(pt)return action('canvas',{position:pt})
  const box=await page().locator('canvas').boundingBox()
  await action('canvas',{position:{x:box.width*pads[i].x/1000,y:box.height*pads[i].y/640}})
 }
 const build=async(i,type)=>{
  await clickUntil('build '+i,async()=>{await action('#'+type);await pad(i)},()=>pad(i),()=>st().towers.some(t=>t.slot===i&&t.type===type))
  log('build',{slot:i,type})
 }
 const screenshot=async id=>page().screenshot({path:evidence+'/'+name+'-'+id+'.png'})
 // Camera moves 32.5% of the remaining distance per frame (dt capped at 0.05, rate 6.5): 16 frames leave ~0.2% of it.
 // Draw n frames at full speed so the camera or scene settles. Without a GPU this is CPU-heavy, so use it only where there is no time pressure.
 const drawFrames=async n=>{
  if(!slow){await page().waitForTimeout(1500);return}
  const before=await page().evaluate(()=>window.framesRun)
  await page().evaluate(n=>{window.fastFrames=n},n)
  await page().waitForFunction(([b,n])=>window.framesRun>=b+n,[before,n],{timeout:T(120000),polling:100})
 }
 // The hint line and a wait for a condition on the page, used by the keyboard-preview and reduced-motion steps.
 const hint=()=>page().locator('#hint').innerText()
 const until=async(fn,ms=T(5000))=>{
  const end=Date.now()+ms
  while(!(await fn())){
   if(Date.now()>end)throw Error('Timeout hint '+await hint())
   await page().waitForTimeout(50)
  }
 }
 return {wait,action,clickUntil,holdWhileRedrawing,pad,build,screenshot,drawFrames,hint,until}
}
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
 // Exercise the very first playtest record and commands on a LAN-style HTTP origin.
 Object.defineProperty(crypto,'randomUUID',{value:undefined})
 window.buildAttempts=0
 const WS=window.WebSocket
  window.WebSocket=class extends WS{
   send(msg){
    if(this.url.endsWith('/play')&&['build','upgrade'].includes(JSON.parse(msg).type)){
      window.buildAttempts++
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
 const {wait,action,clickUntil,holdWhileRedrawing,pad,build,screenshot,drawFrames,hint,until}=helpers({mobile,name,log,get page(){return page},get s(){return s}})
 try{
  // Desktop logs the match locally (?playtest) for the export check; the phone run shows its status line (?playtest=phone).
  await page.goto(mobile?base+'/?playtest=phone':base+'/?playtest',{timeout:30000})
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
  await wait(()=>s.phase==='playing',T(30000))
  assert.equal(s.plan.lane,'lower')
  log('autonomous plan',{plan:s.plan})
  if(!mobile){
   // Before the first tower is placed the first batch cannot release, so the scene is still and safe to shoot.
   for(const cam of ['tactical','top','cinematic']){
    await page.click(`[data-cam="${cam}"]`)
    await drawFrames(16)
    await screenshot('cam-'+cam)
   }
   await page.click('[data-cam="tactical"]')
   await drawFrames(16)
  }
  if(!mobile){
   assert(s.money>=60&&!s.towers.some(t=>t.slot===0))
   const priorHint=await hint()
   await page.focus('#take')
   await page.keyboard.press('Tab')
   assert.equal(await page.evaluate(()=>document.activeElement.id),'lane')
   await page.keyboard.press('Digit1')
   await page.keyboard.press('Shift+Digit1')
   assert.equal(await page.evaluate(()=>window.buildAttempts),0)
   assert.equal(await hint(),priorHint)
   assert(!s.towers.some(t=>t.slot===0))
   log('lane select keeps digits',{money:s.money,hint:await hint()})
   await page.keyboard.press('Tab')
   // Shift+5 previews the range of the picked type on an empty pad: no money spent, no tower added, the hint says so.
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
   // Move the pointer off the toolbar so the hover state does not make the switch look on.
   await page.mouse.move(1,1)
   await drawFrames(3)
   await screenshot('motion-low')
   // With motion reduced a camera switch lands in its place on the next frame. Every pad is compared, as fractions of the canvas.
   const padFractions=()=>page.evaluate(()=>{
    const r=document.querySelector('canvas').getBoundingClientRect()
    return [0,1,2,3,4,5,6,7].map(i=>{const p=window.__stationProjectPad(i);return {x:p.x/r.width,y:p.y/r.height}})
   })
   const farthest=(a,b)=>Math.max(...a.map((p,i)=>Math.max(Math.abs(p.x-b[i].x),Math.abs(p.y-b[i].y))))
   const tactical=await padFractions()
   await action('[data-cam="top"]')
   await drawFrames(1)
   const quick=await padFractions()
   await drawFrames(16)
   const settled=await padFractions()
   assert(farthest(quick,tactical)>0.02,'top camera did not move the view')
   assert(farthest(quick,settled)<0.01,'camera eased instead of jumping')
   log('camera jumped in one frame',{moved:farthest(quick,tactical)})
   await action('[data-cam="tactical"]')
   await drawFrames(16)
   s=undefined
   await page.reload({timeout:30000})
   await wait(()=>s?.phase==='playing',T(15000))
   assert.equal(await page.evaluate(()=>localStorage.motion),'low')
   assert.equal((await page.locator('#motion-toggle').innerText()).trim(),'動態 關')
   await action('#motion-toggle')
   assert.equal(await page.evaluate(()=>localStorage.motion),'full')
   log('motion switch kept across reload')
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
   // Tower cards: the icon and the price sit fully inside each card, and the price keeps 5 px from the bottom edge.
   const cards=await page.evaluate(()=>[...document.querySelectorAll('#weapons button.weapon-card')].map(b=>{
    const r=b.getBoundingClientRect(),i=b.querySelector('.weapon-icon').getBoundingClientRect(),c=b.querySelector('.weapon-cost').getBoundingClientRect()
    return {top:r.top,bottom:r.bottom,iconTop:i.top,iconBottom:i.bottom,costTop:c.top,costBottom:c.bottom}
   }))
   assert.equal(cards.length,3,'three tower cards')
   for(const c of cards){
    assert(c.iconTop>=c.top&&c.iconBottom<=c.bottom,'icon outside its card: '+JSON.stringify(c))
    assert(c.costTop>=c.top&&c.costBottom<=c.bottom-5,'price too close to the card edge: '+JSON.stringify(c))
   }
   log('tower cards fit',{cards})
   // The local playtest bar wraps inside 390 px and sits below the game, not over it.
   const bar=await page.locator('#playtest').boundingBox(),stage=await page.locator('canvas').boundingBox()
   assert(bar.x>=0&&bar.x+bar.width<=390,'playtest bar wider than the phone: '+JSON.stringify(bar))
   assert(bar.y>=stage.y+stage.height||bar.y+bar.height<=stage.y,'playtest bar covers the game')
   await page.locator('#playtest').scrollIntoViewIfNeeded()
   await screenshot('playtest-bottom')
   log('playtest bar fits the phone',{bar})
   await action('#take');await wait(()=>s.manual&&!s.plan)
   log('takeover')
   // Focus-armor button sits in the manual panel: press it while taken over, check the event, then press again to return to front focus.
   await clickUntil('focus armor',()=>action('#priority'),()=>action('#priority'),()=>s.priority==='strong'&&s.events.some(e=>e.text.includes('優先重甲')))
   log('focus armor',{priority:s.priority,event:'優先重甲'})
   await clickUntil('focus front',()=>action('#priority'),()=>action('#priority'),()=>s.priority==='first'&&s.events.some(e=>e.text.includes('優先前排')))
   log('focus front',{priority:s.priority,event:'優先前排'})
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
   if(slow)await tab2.addInitScript(slowFrames,5000)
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
   // Wave 3 armor shot runs beside the upgrades, so the upgrade timing stays as it was.
   const wave3Shot=(async()=>{
    await wait(()=>s.wave>=3&&s.enemies.some(e=>e.heavy),T(240000))
    await drawFrames(4)
    await screenshot('wave3')
    log('armor on field',{heavy:s.enemies.filter(e=>e.heavy).length})
   })().catch(e=>e)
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
   const shot3=await wave3Shot
   if(shot3 instanceof Error)throw shot3
   // The icebreaker is the last enemy of wave 5 and is on the field for about 14 to 20 s, so shoot it as soon as it appears.
   await wait(()=>s.wave===5&&s.enemies.some(e=>e.boss),T(240000))
   await drawFrames(4)
   await screenshot('wave5')
   log('icebreaker on field',{boss:s.enemies.filter(e=>e.boss).length})
   await page.setViewportSize({width:390,height:844})
   await drawFrames(4)
   await screenshot('wave5-390')
   await page.setViewportSize(viewport)
   await wait(()=>s.phase!=='playing',180000)
   await screenshot('end')
   log('settlement',{phase:s.phase,hp:s.hp,kills:s.kills,seconds:s.tick/20})
   // Narrow settlement: 再戰一局 and 換地圖 sit side by side inside the card.
   await page.setViewportSize({width:390,height:844})
   await screenshot('end-390')
   const row=await page.evaluate(()=>{
    const card=document.querySelector('#debrief .debrief-card').getBoundingClientRect()
    const buttons=[...document.querySelectorAll('.debrief-actions .debrief-cta')].map(b=>b.getBoundingClientRect())
    return {inside:buttons.every(b=>b.left>=card.left&&b.right<=card.right),sameRow:buttons.length===2&&Math.abs(buttons[0].top-buttons[1].top)<2,sameHeight:buttons.length===2&&Math.abs(buttons[0].height-buttons[1].height)<1,heights:buttons.map(b=>b.height),count:buttons.length}
   })
   assert(row.count===2&&row.sameRow&&row.inside,'settlement buttons must sit side by side inside the card: '+JSON.stringify(row))
   assert(row.sameHeight,'settlement buttons must have the same height: '+JSON.stringify(row))
   log('narrow settlement buttons',row)
   await page.setViewportSize(viewport)
   assert.equal(s.phase,'won')
   assert.equal(observed.size,5)
   // Export the local playtest log. The last session is this page's match; a reload starts a new in-memory log.
   const [download]=await Promise.all([page.waitForEvent('download'),action('#playtest-export')])
   await download.saveAs(evidence+'/playtest.json')
   const text=readFileSync(evidence+'/playtest.json','utf8')
   assert.match(JSON.parse(text)[0].sampleId,/^[0-9a-f]{32}$/)
   const last=JSON.parse(text).at(-1)
   assert.equal(last.ended,true)
   assert.equal(last.phase,'won')
   assert.equal(last.wave,5)
   assert.equal(last.built,true)
   assert.equal(last.automated,true)
   assert.doesNotMatch(text,/少放|上路|下路|班長|走上路|走下路/)
   log('playtest export',{sessions:JSON.parse(text).length,last:{phase:last.phase,wave:last.wave,inputs:last.inputs}})
   const prior=s.roomId
   await action('#replay')
   await wait(()=>prior!==s.roomId&&s.phase==='playing'&&s.wave===1&&!s.towers.length)
   log('replay')
   // Replay stays on the map just played (this run is 極地中繼站).
   assert.equal(s.ridge,false)
   assert.match(await page.locator('canvas').getAttribute('aria-label'),/極地中繼站/)
   log('replay keeps the map',{ridge:s.ridge})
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
// 暮光裂谷: pick the map, start at once, build one tower, release the first batch. Desktop then checks the
// camera shots, a reload, and the switch back to the briefing, which must keep the map.
async function twilight(mobile){
 const viewport=mobile?{width:390,height:844}:{width:1440,height:900}
 const name=mobile?'mobile':'desktop'
 const page=await browser.newPage({viewport,isMobile:mobile,hasTouch:mobile})
 await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//,r=>r.abort())
 if(slow)await page.addInitScript(slowFrames,5000)
 page.setDefaultTimeout(slow?30000:6000)
 let s,sockets=0
 const rows=[]
 result.tests.push({name:'ridge-'+name,viewport,rows})
 const log=(test,info={})=>{
  const row={test,tick:s?.tick,wave:s?.wave,...info}
  rows.push(row);console.log('ridge-'+name,JSON.stringify(row));save()
 }
 page.on('pageerror',e=>{result.errors.push(e.message);console.error(e.message)})
 page.on('websocket',ws=>{
  if(!ws.url().endsWith('/play'))return
  sockets++
  ws.on('framereceived',({payload})=>{
   const data=JSON.parse(payload)
   if(data.phase)s=data
  })
 })
 // Own prefix, so the ridge screenshots do not overwrite the 極地中繼站 ones with the same name
 const {wait,action,build,screenshot,drawFrames}=helpers({mobile,name:'ridge-'+name,log,get page(){return page},get s(){return s}})
 const label=()=>page.locator('canvas').getAttribute('aria-label')
 try{
  await page.goto(base,{timeout:30000})
  if(slow&&process.platform==='win32')await lowerGpuPriority()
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
   // The whole briefing, including the start button, fits without scrolling.
   const fit=await page.evaluate(()=>{const c=document.querySelector('.briefing-card');return {scroll:c.scrollHeight,client:c.clientHeight}})
   log('briefing fits',fit)
   assert(fit.scroll<=fit.client,'briefing card needs scrolling: '+JSON.stringify(fit))
  }else{
   // Four switches must leave exactly one canvas, and the last pick still wins.
   for(let i=0;i<4;i++)await action(`[data-map="${i%2?'ice':'ridge'}"]`)
   await action('[data-map="ridge"]')
   assert.equal(await page.locator('canvas').count(),1)
   assert.match(await label(),/暮光裂谷/)
   log('four switches left one canvas',{canvases:await page.locator('canvas').count()})
  }
  // Start and build at once: the first frame after the map change may not be drawn yet, so the pad click must still count.
  await action(mobile?'#briefing-start':'#start')
  await wait(()=>s.phase==='playing',T(30000))
  assert.equal(s.ridge,true)
  log('started on ridge',{ridge:s.ridge,plan:s.plan})
  await build(2,'gun')
  await wait(()=>s.last,T(20000))
  assert.equal(s.last.lane,'lower')
  log('first batch',{last:s.last})
  if(mobile){
   await page.evaluate(()=>{document.activeElement?.blur();scrollTo(0,0)})
   await screenshot('play')
   const sizes=await page.evaluate(()=>({width:document.documentElement.scrollWidth}))
   log('play layout',sizes)
   assert(sizes.width<=390)
   // Lose on purpose: retry in wave 1, skip the guide, build nothing, and wait for the core to fall.
   await action('#retry')
   await wait(()=>s.phase==='playing'&&s.wave===1&&!s.towers.length,T(15000))
   await action('#skip')
   await wait(()=>s.phase!=='playing',T(150000))
   assert.equal(s.phase,'lost')
   log('lost without towers',{phase:s.phase,hp:s.hp,seconds:s.tick/20})
   await page.locator('#debrief .debrief-card').waitFor({state:'visible'})
   await page.evaluate(()=>{document.activeElement?.blur()})
   await page.waitForTimeout(T(450))
   await screenshot('end')
   const end=await page.evaluate(()=>{
    const card=document.querySelector('#debrief .debrief-card').getBoundingClientRect()
    const buttons=[...document.querySelectorAll('.debrief-actions .debrief-cta')].map(b=>b.getBoundingClientRect())
    return {width:document.documentElement.scrollWidth,inside:buttons.length===2&&buttons.every(b=>b.left>=card.left&&b.right<=card.right&&b.bottom<=card.bottom),sameHeight:buttons.length===2&&Math.abs(buttons[0].height-buttons[1].height)<1,heights:buttons.map(b=>b.height)}
   })
   log('end buttons',end)
   assert(end.width<=390,'end screen must not be wider than 390: '+JSON.stringify(end))
   assert(end.inside,'end buttons must sit inside the card: '+JSON.stringify(end))
   assert(end.sameHeight,'end buttons must have the same height: '+JSON.stringify(end))
   // Tap 換地圖: back to the briefing on the same connection, the picker still on 暮光裂谷.
   const before=sockets
   await action('#debrief-switch')
   await wait(()=>s.phase==='ready',T(15000))
   await page.locator('#briefing').waitFor()
   await page.locator('[data-map="ridge"][aria-pressed="true"]').waitFor()
   assert.equal(sockets,before,'換地圖 must not reconnect or reload')
   assert.match(await label(),/暮光裂谷/)
   log('lobby keeps connection and map',{sockets,before,phase:s.phase})
   // Pick 極地中繼站 and start: the game must run on the ice map.
   await action('[data-map="ice"]')
   await page.locator('[data-map="ice"][aria-pressed="true"]').waitFor()
   await action('#start')
   await wait(()=>s.phase==='playing',T(15000))
   assert.equal(s.ridge,false)
   assert.match(await label(),/極地中繼站/)
   log('ice map starts after lobby',{ridge:s.ridge})
  }else{
   for(const preset of ['tactical','top','cinematic']){
    await action(`[data-cam="${preset}"]`)
    await drawFrames(16)
    await screenshot('camera-'+preset)
   }
   s=undefined
   await page.reload({timeout:30000})
   await wait(()=>s?.phase==='playing'&&s.ridge===true,T(15000))
   await page.locator('canvas').waitFor()
   assert.match(await label(),/暮光裂谷/)
  // The socket receives the first state a moment before the page has drawn it.
  await page.locator('[data-map]').first().waitFor({state:'hidden'})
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


