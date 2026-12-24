import {chromium} from 'playwright'
import {mkdirSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import os from 'node:os'
import {pads} from './geometry.ts'
const base=process.env.GAME_URL||'http://127.0.0.1:5189'
const evidence=process.env.OUTPUT_DIR||'test-results'
mkdirSync(evidence,{recursive:true})
// GitHub runners have no GPU; CI (CI=true) gets software WebGL. Local runs keep the default GPU path.
const args=(process.env.LAB_ARGS||'').split(' ').filter(Boolean)
console.log('LAB args',args.join(' '),'gap',process.env.LAB_GAP,'speed',process.env.LAB_SPEED,'still',process.env.LAB_STILL)
// CI runners are much slower, so waits are longer there.
const slow=!!process.env.CI
const T=ms=>slow?ms*3:ms
const browser=await chromium.launch({channel:process.platform==='win32'?'msedge':undefined,args})
const result={date:new Date().toISOString(),base,browser:browser.version(),tests:[],errors:[]}
const save=()=>writeFileSync(evidence+'/e2e.json',JSON.stringify(result,null,2))
async function run(mobile){
 const viewport=mobile?{width:390,height:844}:{width:1440,height:900}
 const name=mobile?'mobile':'desktop'
 const page=await browser.newPage({viewport,isMobile:mobile,hasTouch:mobile})
 await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//,r=>r.abort())
 // Without a GPU, drawing takes all the CPU and the game server starves, so CI draws a frame every 1.5 s.
 if(+process.env.LAB_GAP)await page.addInitScript(gap=>{
  const draw=window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame=fn=>setTimeout(()=>draw(fn),gap)
 },+process.env.LAB_GAP)
 await page.addInitScript(()=>{const raf=window.requestAnimationFrame.bind(window);window.labFrames=0;window.requestAnimationFrame=fn=>raf(t=>{window.labFrames++;fn(t)})})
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
  const until=Date.now()+ms
  while(!fn()){
   if(Date.now()>until)throw Error('Timeout '+fn+' '+JSON.stringify([s?.phase,s?.tick,s?.plan,s?.towers,s?.events]))
   await page.waitForTimeout(20)
  }
 }
 const action=async(sel,opt={})=>page.locator(sel)[mobile?'tap':'click'](opt)
 const pad=async i=>{
  const pt=await page.evaluate(slot=>window.__stationProjectPad?.(slot),i)
  if(pt)return action('canvas',{position:pt})
  const box=await page.locator('canvas').boundingBox()
  await action('canvas',{position:{x:box.width*pads[i].x/1000,y:box.height*pads[i].y/640}})
 }
 // A click can reach the game too late on a slow machine. The game then refuses it, and a player would click again.
 const clickUntil=async(click,done)=>{
  for(let again=0;;again++){
   const seq=s.seq,refused=()=>s.events.find(e=>e.seq>seq&&e.kind==='拒絕'&&/過期|局面已更新/.test(e.text))
   await click(again)
   await wait(()=>done()||refused())
   if(done())return
   if(!slow||again===3)throw Error('The game refused the click: '+refused().text)
   log('LATE click, trying again',{refused:refused().text})
  }
 }
 const build=async(i,type)=>{
  await clickUntil(async()=>{await action('#'+type);await pad(i)},()=>s.towers.some(t=>t.slot===i&&t.type===type))
  log('build',{slot:i,type})
 }
 // Hold the button down while a new game state redraws the page, then let go. The click must still count.
 const holdWhileRedrawing=async sel=>{
  const box=await page.locator(sel).boundingBox()
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
  await page.mouse.down()
  await page.evaluate(state=>window.testSocket.onmessage({data:JSON.stringify(state)}),{...s,power:s.power==='upper'?'lower':'upper'})
  await page.mouse.up()
 }
 const screenshot=async id=>page.screenshot({path:evidence+'/'+name+'-'+id+'.png'})
 const cdp=await browser.newBrowserCDPSession(),cpu=async()=>(await cdp.send('SystemInfo.getProcessInfo')).processInfo
 const priorities=async()=>{const o={test:os.getPriority()};for(const p of await cpu())try{o[p.type]=os.getPriority(p.id)}catch(e){o[p.type]=e.code}return JSON.stringify(o)}
 console.log('LAB priority before',name,await priorities())
 if(process.env.LAB_PRIO&&process.platform==='win32'){for(const p of await cpu())if(p.type==='GPU')os.setPriority(p.id,+process.env.LAB_PRIO);console.log('LAB priority after',name,await priorities())}
 let c0,t0,tick0
 const lab=async()=>{if(!c0)return;const c1=await cpu(),sec=(Date.now()-t0)/1000,use={};for(const p of c1){const q=c0.find(x=>x.id===p.id);use[p.type]=+((use[p.type]||0)+(p.cpuTime-(q?.cpuTime||0))/sec).toFixed(2)}
  console.log('LAB',name,JSON.stringify({seconds:Math.round(sec),ticksPerSecond:+((s.tick-tick0)/sec).toFixed(1),framesPerSecond:+(await page.evaluate(()=>window.labFrames).catch(()=>NaN)/sec).toFixed(2),coresUsed:use}))}
 try{
  await page.goto(base,{timeout:30000})
  if(process.env.LAB_STILL)await page.addStyleTag({content:'*,*::before,*::after{animation:none!important;transition:none!important;backdrop-filter:none!important}'})
  await wait(()=>s?.phase==='ready',T(15000))
  await page.locator('canvas').waitFor()
  await page.waitForTimeout(450)
  await action('#start')
  await wait(()=>s.phase==='playing')
  c0=await cpu();t0=Date.now();tick0=s.tick
  assert.equal(s.plan.lane,'lower')
  log('autonomous plan',{plan:s.plan})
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
  }else{
   await build(1,'blast')
   await wait(()=>s.money>=70,T(16000))
   await build(2,'slow')
   await screenshot('play')
   for(const level of [2,3])for(const slot of [0,1,2]){
    await wait(()=>s.money>=60*(level-1),T(30000))
    const first=level===2&&slot===0
    await clickUntil(async again=>{if(!again)await pad(slot);if(first){await page.locator('#upgrade').waitFor();await holdWhileRedrawing('#upgrade')}else await action('#upgrade')},()=>s.towers.some(t=>t.slot===slot&&t.level===level))
    if(first)log('a held button survives a redraw')
    log('upgrade',{slot,level})
   }
   await wait(()=>s.phase!=='playing',180000)
   await screenshot('end')
   await lab();c0=null
   log('settlement',{phase:s.phase,hp:s.hp,kills:s.kills,seconds:s.tick/20})
   assert.equal(s.phase,'won')
   assert.equal(observed.size,5)
   const prior=s.roomId
   await action('#replay')
   await wait(()=>prior!==s.roomId&&s.phase==='playing'&&s.wave===1&&!s.towers.length)
   log('replay')
  }
  await lab()
  const samples=await page.evaluate(()=>window.samples)
  log('send to resource display mutation + animation frame (ms)',{samples,p95:[...samples].sort((a,b)=>a-b)[Math.ceil(samples.length*.95)-1]})
 }catch(e){await lab().catch(()=>{});c0=null;await screenshot('failure').catch(()=>{});throw e}
 finally{await page.close()}
}
try{
 for(const mobile of [false,true]){
  try{await run(mobile)}catch(e){console.error(e);result.errors.push((mobile?'mobile':'desktop')+': '+e.message)}
 }
 result.pass=!result.errors.length
 if(!result.pass)process.exitCode=1
}finally{save();await browser.close()}


