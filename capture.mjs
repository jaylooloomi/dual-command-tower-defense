import {Room} from './room.ts'
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdirSync,existsSync} from 'node:fs'
import assert from 'node:assert/strict'

// Screenshot tool for README images. The rules are the real Room; the page is the real build.
// The only fake parts are time and the connection: the browser clock moves only when this script steps it, one 50 ms
// tick per frame, so a tick on the server is one frame on screen and the effects do not pile up as they do on a slow
// CI GPU. The WebSocket is a stand-in that hands the page the states this script computes.
// Usage: node capture.mjs [outDir] [shotName|all]    PLAN_ONLY=1 prints the chosen ticks without starting a browser.
const out=process.argv[2]||'test-results/capture'
const only=process.argv[3]||'all'
const planOnly=process.env.PLAN_ONLY==='1'
const port=Number(process.env.CAPTURE_PORT||5197)
const LEAD=40 // frames drawn before the shot tick, so only the last two seconds of effects are on screen
const cost={gun:60,blast:90,slow:70}
const t0=Date.now()
const log=(...args)=>console.log(`[${((Date.now()-t0)/1000).toFixed(1)}s]`,...args)

// Ridge: the same three towers, built on pads 2, 1, 0 (0, 1, 2 loses).
const RIDGE_TYPES=['gun','blast','slow']
// The fixed plays. Each lists the build order (tower type and pad slot); the same order replays identically.
const shots=[
 {name:'armor-wave3',ridge:false,wave:3,types:['gun','blast','slow'],slots:[0,1,2],route:'auto',viewport:[1440,900],zoom:70,score:armorScore},
 {name:'icebreaker-ice',ridge:false,wave:5,types:['gun','blast','slow'],slots:[0,1,2],route:'auto',viewport:[1440,900],zoom:60,score:bossScore},
 {name:'icebreaker-ridge',ridge:true,wave:5,types:RIDGE_TYPES,slots:[2,1,0],route:'auto',viewport:[1440,900],zoom:60,score:bossScore},
 {name:'icebreaker-390',ridge:false,wave:5,types:['gun','blast','slow'],slots:[0,1,2],route:'auto',viewport:[390,844],zoom:75,score:bossScore,sameAs:'icebreaker-ice'},
 // Same tick as icebreaker-ice, camera left at the player's default distance.
 {name:'icebreaker-default',ridge:false,wave:5,types:['gun','blast','slow'],slots:[0,1,2],route:'auto',viewport:[1440,900],score:bossScore,sameAs:'icebreaker-ice'},
 // The boss has just been hit and is slowed, so the frost and the hit flash are on screen.
 {name:'icebreaker-hit',ridge:false,wave:5,types:['gun','blast','slow'],slots:[0,1,2],route:'auto',viewport:[1440,900],zoom:60,score:hitScore},
]

// Enemies in the lane that the camera shows (p from 0 to 1 along the route).
const onRoute=s=>s.enemies.filter(e=>e.p>=0&&e.p<1)

// Armor shot: a wave-3 moment with at least two heavy units and at least two ordinary ones on the route in the middle part.
function armorScore(s){
 if(s.wave!==3||s.phase!=='playing')return -1
 const mid=onRoute(s).filter(e=>e.p>.15&&e.p<.85)
 const heavy=mid.filter(e=>e.heavy&&!e.boss).length
 const normal=mid.filter(e=>!e.heavy&&!e.boss).length
 return heavy>=2&&normal>=2?heavy*3+normal:-1
}

// Icebreaker shot: the boss is alive in the middle of its route, not hit or slowed in the last 5 ticks (so its
// shape and name are not covered by the hit flash or the frost). Nothing else may be near it on the route.
// ctx.relaxSlow lets a slowed boss through when no unslowed tick exists.
function bossScore(s,ctx){
 if(s.wave!==5||s.phase!=='playing')return -1
 const boss=s.enemies.find(e=>e.boss&&e.hp>0&&e.p>.3&&e.p<.65)
 if(!boss)return -1
 if(ctx.hit)return -1
 if(!ctx.relaxSlow&&ctx.slowed)return -1
 const near=onRoute(s).filter(e=>e!==boss&&Math.abs(e.p-boss.p)<.1).length
 return near===0?1000-Math.abs(boss.p-.5)*100:-near
}

// Hit shot: the boss lost HP this tick and is slowed, in the middle of its route.
function hitScore(s,ctx){
 if(s.wave!==5||s.phase!=='playing')return -1
 const boss=s.enemies.find(e=>e.boss&&e.hp>0&&e.p>.3&&e.p<.65)
 if(!boss||!ctx.justHit||boss.slow<=s.tick)return -1
 if(!s.towers.some(t=>t.type==='blast'&&t.shot===s.tick&&t.target===boss.id))return -1
 return 1000-Math.abs(boss.p-.5)*100
}

// One deterministic play. Yields the room state after every tick. Commands follow the same rules as balance.mjs.
function* play(shot){
 const room=new Room(),s=room.s
 const send=(type,args={})=>{
  const r=room.command('human',{type,...args,roomId:s.roomId,commandId:crypto.randomUUID(),basedOnSeq:s.seq,expiresAtTick:s.tick+100})
  assert(r.ok,type+' rejected')
 }
 send('start',{ridge:shot.ridge})
 let placed=0
 while(s.phase==='playing'&&s.tick<15000){
  if(placed<shot.types.length&&s.money>=cost[shot.types[placed]]){
   send('build',{slot:shot.slots[placed],tower:shot.types[placed]});placed++
  }else if(placed===shot.types.length){
   const t=s.towers.find(t=>t.level===1)??s.towers.find(t=>t.level===2)
   if(t&&s.money>=60*t.level)send('upgrade',{slot:t.slot})
  }
  room.tick()
  yield s
 }
}

// Pass 1: run the play with no browser and find the tick the score likes best (earliest on a tie).
// The boss's HP over the last 7 samples tells whether it was hit recently; a strict scan is tried first.
function scan(shot,relaxSlow){
 let best={score:-1,index:-1,tick:-1,state:null},index=0,end=null
 const hp=[],slow=[]
 for(const s of play(shot)){
  const boss=s.enemies.find(e=>e.boss&&e.hp>0)
  slow.push(!!boss&&boss.slow>s.tick)
  if(slow.length>6)slow.shift()
  hp.push(boss?boss.hp:null)
  if(hp.length>7)hp.shift()
  const pairs=hp.slice(1).map((h,i)=>[hp[i],h])
  const ctx={
   relaxSlow,slowed:slow.some(Boolean),
   justHit:pairs.length>0&&pairs[pairs.length-1][0]!==null&&pairs[pairs.length-1][1]!==null&&pairs[pairs.length-1][1]<pairs[pairs.length-1][0],
   hit:pairs.some(([a,b])=>a!==null&&b!==null&&b<a)
  }
  const score=shot.score(s,ctx)
  if(score>best.score)best={score,index,tick:s.tick,state:structuredClone(s)}
  index++
  end=s
 }
 best.end=end?{phase:end.phase,wave:end.wave,core:end.hp,tick:end.tick}:null
 return best
}
function pickTick(shot){
 let best=scan(shot,false)
 if(best.index<0)best=scan(shot,true)
 assert(best.index>=0,shot.name+': no tick matches')
 return best
}
function describe(state){
 const enemies=onRoute(state).map(e=>`${e.lane}${e.heavy?'/重甲':''}${e.boss?'/破冰':''} p=${e.p.toFixed(2)} hp=${Math.round(e.hp)}`)
 return {tick:state.tick,wave:state.wave,core:state.hp,phase:state.phase,enemies}
}

// Every stage has its own time limit, so a stall names the stage it stopped in.
async function stage(name,ms,promise){
 let timer
 const limit=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('stalled at: '+name)),ms)})
 try{
  const value=await Promise.race([promise,limit])
  log('ok',name)
  return value
 }finally{
  clearTimeout(timer)
 }
}

// Pass 2: replay the same play and send each state from LEAD ticks before the shot, one frame per state.
async function shoot(browser,shot,pick){
 const [width,height]=shot.viewport
 const context=await stage('new context',30000,browser.newContext({viewport:{width,height}}))
 await context.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//,r=>r.abort())
 await context.addInitScript(()=>{
  // Seeded random keeps the camera shake, and so the image, the same on every run.
  let seed=12345
  Math.random=()=>{seed=(seed*16807)%2147483647;return (seed-1)/2147483646}
  // Clock and frames: requestAnimationFrame callbacks run only when __step advances the clock.
  let now=0,queue=[],nextId=1
  performance.now=()=>now
  window.requestAnimationFrame=fn=>{const id=nextId++;queue.push({id,fn});return id}
  window.cancelAnimationFrame=id=>{queue=queue.filter(q=>q.id!==id)}
  window.__step=ms=>{
   let left=ms
   while(left>0){
    const chunk=Math.min(50,left)
    left-=chunk
    now+=chunk
    const run=queue;queue=[]
    for(const q of run)q.fn(now)
   }
  }
  // Stand-in for the server socket: the game only uses onopen, onmessage, onclose, send and readyState.
  class FakeSocket{
   constructor(url){
    this.url=url
    this.readyState=1
    window.__socket=this
    setTimeout(()=>{if(this.onopen)this.onopen({})},0)
   }
   send(){}
   close(){}
  }
  window.WebSocket=FakeSocket
 })
 const page=await stage('new page',30000,context.newPage())
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 await stage('load page',60000,page.goto(`http://127.0.0.1:${port}`,{timeout:60000}))
 // The session key marks the page as connected; the fake socket hands it over here.
 await stage('connect',60000,page.evaluate(()=>window.__socket.onmessage({data:JSON.stringify({key:'capture'})})))
 await stage('connected status',60000,page.waitForFunction(()=>document.querySelector('#net')?.textContent.includes('已連線'),null,{timeout:60000,polling:100}))
 await stage('hide banner',10000,page.addStyleTag({content:'#banner{display:none!important}'}))

 // Each state is handed to the page and drawn in one call, so the order cannot slip.
 const feed=(json,ms)=>page.evaluate(([json,ms])=>{window.__socket.onmessage({data:json});window.__step(ms)},[json,ms])
 const first=pick.index-LEAD
 let index=0
 for(const state of play(shot)){
  if(index>=first&&index<=pick.index){
   const json=JSON.stringify(state)
   if(index===first){
    // The first state may switch the map; the zoom then goes to whichever canvas is on screen.
    await stage('first state',60000,feed(json,0))
    if(shot.zoom)await stage('zoom',10000,page.evaluate(zoom=>{for(const c of document.querySelectorAll('canvas'))c.dispatchEvent(new WheelEvent('wheel',{deltaY:-(92-zoom)/0.045,cancelable:true}))},shot.zoom))
    await stage('first frame',60000,page.evaluate(()=>window.__step(50)))
   }else await stage('frame '+(index-first),60000,feed(json,50))
  }
  index++
  if(index>pick.index)break
 }
 await stage('settle',10000,page.evaluate(()=>new Promise(r=>setTimeout(r,200))))
 const file=`${out}/${shot.name}.png`
 await stage('screenshot',60000,page.screenshot({path:file}))
 assert.deepEqual(errors,[],'page errors')
 await context.close()
 return file
}

const plans=[]
for(const shot of shots){
 if(shot.sameAs){
  plans.push({shot,pick:plans.find(p=>p.shot.name===shot.sameAs).pick})
  continue
 }
 plans.push({shot,pick:pickTick(shot)})
}
for(const {shot,pick} of plans){
 log(shot.name,JSON.stringify(describe(pick.state)),'END',JSON.stringify(pick.end))
}
if(planOnly)process.exit(0)

mkdirSync(out,{recursive:true})
assert(existsSync('dist/index.html'),'run vite build first')
const env={...process.env,RULES_ONLY:'1',PORT:String(port),TEST_SPEED:'1'}
delete env.GAME_AGENT
const server=spawn(process.execPath,['server.ts'],{env,stdio:['ignore','pipe','inherit']})
try{
 await stage('server',30000,Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('server failed')})]))
 const browser=await stage('browser',120000,chromium.launch({args:['--use-angle=swiftshader-webgl','--enable-unsafe-swiftshader']}))
 try{
  for(const {shot,pick} of plans){
   if(only!=='all'&&only!==shot.name)continue
   const file=await shoot(browser,shot,pick)
   log('saved',file,JSON.stringify(describe(pick.state)))
  }
 }finally{
  await browser.close()
 }
}finally{
 server.kill()
}
