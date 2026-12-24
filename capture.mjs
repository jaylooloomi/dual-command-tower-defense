import {Room} from './room.ts'
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdirSync,existsSync} from 'node:fs'
import assert from 'node:assert/strict'

// Screenshot tool for README images. The rules are the real Room; the page is the real build.
// The only fake part is time: the browser clock moves only when this script steps it, one 50 ms tick per frame,
// so a tick on the server is one frame on screen and the explosions do not pile up as they do on a slow CI GPU.
// Usage: node capture.mjs [outDir]    PLAN_ONLY=1 prints the chosen ticks without starting a browser.
const out=process.argv[2]||'test-results/capture'
const planOnly=process.env.PLAN_ONLY==='1'
const port=Number(process.env.CAPTURE_PORT||5197)
const LEAD=40 // frames drawn before the shot tick, so only the last two seconds of effects are on screen
const cost={gun:60,blast:90,slow:70}

// Ridge: the same three towers, built on pads 2, 1, 0 (0, 1, 2 loses).
const RIDGE_TYPES=['gun','blast','slow']
// The fixed plays. Each lists the build order (tower type and pad slot); the same order replays identically.
const shots=[
 {name:'armor-wave3',ridge:false,wave:3,types:['gun','blast','slow'],slots:[0,1,2],route:'auto',viewport:[1440,900],score:armorScore},
 {name:'icebreaker-ice',ridge:false,wave:5,types:['gun','blast','slow'],slots:[0,1,2],route:'auto',viewport:[1440,900],score:bossScore},
 {name:'icebreaker-ridge',ridge:true,wave:5,types:RIDGE_TYPES,slots:[2,1,0],route:'auto',viewport:[1440,900],score:bossScore},
 {name:'icebreaker-390',ridge:false,wave:5,types:['gun','blast','slow'],slots:[0,1,2],route:'auto',viewport:[390,844],score:bossScore,sameAs:'icebreaker-ice'},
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

// Icebreaker shot: the boss is alive in the middle of its route; more units on screen make the scene clearer.
function bossScore(s){
 if(s.wave!==5||s.phase!=='playing')return -1
 const boss=s.enemies.find(e=>e.boss&&e.hp>0&&e.p>.3&&e.p<.6)
 if(!boss)return -1
 return onRoute(s).length
}

// One deterministic play. Yields the room state after every tick. Commands come from the same rules as balance.mjs.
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
function pickTick(shot){
 let best={score:-1,index:-1,tick:-1,state:null},index=0,end=null
 for(const s of play(shot)){
  const score=shot.score(s)
  if(score>best.score)best={score,index,tick:s.tick,state:structuredClone(s)}
  index++
  end=s
 }
 assert(best.index>=0,shot.name+': no tick matches')
 // How the whole play ended, so a layout that loses is visible in the output.
 best.end={phase:end.phase,wave:end.wave,core:end.hp,tick:end.tick}
 return best
}

function describe(state){
 const enemies=onRoute(state).map(e=>`${e.lane}${e.heavy?'/重甲':''}${e.boss?'/破冰':''} p=${e.p.toFixed(2)} hp=${Math.round(e.hp)}`)
 return {tick:state.tick,wave:state.wave,core:state.hp,phase:state.phase,enemies}
}

// Pass 2: replay the same play, send each state to the page from LEAD ticks before the shot, one frame per tick.
async function shoot(browser,shot,pick,server){
 const [width,height]=shot.viewport
 const context=await browser.newContext({viewport:{width,height}})
 await context.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//,r=>r.abort())
 // A seeded random keeps the camera shake, and so the image, the same on every run.
 await context.addInitScript(()=>{
  let seed=12345
  Math.random=()=>{seed=(seed*16807)%2147483647;return (seed-1)/2147483646}
  let now=0,queue=[],nextId=1
  performance.now=()=>now
  window.requestAnimationFrame=fn=>{const id=nextId++;queue.push({id,fn});return id}
  window.cancelAnimationFrame=id=>{queue=queue.filter(q=>q.id!==id)}
  // Advances the clock by ms in frames of at most 50 ms (one tick), running each frame once.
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
  window.__received=0
  const Socket=window.WebSocket
  window.WebSocket=class extends Socket{
   constructor(...args){
    super(...args)
    this.addEventListener('message',e=>{if(!JSON.parse(e.data).key)window.__received++})
   }
  }
 })
 const page=await context.newPage()
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 let socket
 const connected=new Promise(resolve=>{
  page.routeWebSocket(/\/play$/,ws=>{
   socket=ws
   ws.onMessage(raw=>{if(JSON.parse(raw).resume!==undefined){ws.send(JSON.stringify({key:'capture'}));resolve()}})
  })
 })
 await page.goto(`http://127.0.0.1:${port}`,{timeout:60000})
 await connected
 await page.waitForFunction(()=>document.querySelector('#net')?.textContent.includes('已連線'),null,{timeout:60000})
 await page.addStyleTag({content:'#banner{display:none!important}'})

 let sent=0
 const first=pick.index-LEAD
 let index=0
 for(const state of play(shot)){
  if(index>=first&&index<=pick.index){
   socket.send(JSON.stringify(state))
   sent++
   await page.waitForFunction(n=>window.__received>=n,sent,{timeout:60000,polling:50})
   await page.evaluate(()=>window.__step(50))
  }
  index++
  if(index>pick.index)break
 }
 await page.evaluate(()=>new Promise(r=>setTimeout(r,200)))
 const file=`${out}/${shot.name}-${width}.png`
 await page.screenshot({path:file})
 assert.deepEqual(errors,[],'page errors')
 await context.close()
 return file
}

const plans=[]
for(const shot of shots){
 if(shot.sameAs){
  const same=plans.find(p=>p.shot.name===shot.sameAs)
  plans.push({shot,pick:same.pick})
  continue
 }
 const pick=pickTick(shot)
 plans.push({shot,pick})
}
for(const {shot,pick} of plans){
 console.log(shot.name,JSON.stringify(describe(pick.state)),"END",JSON.stringify(pick.end))
}
if(planOnly)process.exit(0)

mkdirSync(out,{recursive:true})
assert(existsSync('dist/index.html'),'run vite build first')
const env={...process.env,RULES_ONLY:'1',PORT:String(port),TEST_SPEED:'1'}
delete env.GAME_AGENT
const server=spawn(process.execPath,['server.ts'],{env,stdio:['ignore','pipe','inherit']})
try{
 await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('server failed')})])
 const browser=await chromium.launch({args:['--use-angle=swiftshader-webgl','--enable-unsafe-swiftshader']})
 try{
  for(const {shot,pick} of plans){
   const file=await shoot(browser,shot,pick,server)
   console.log(file,JSON.stringify(describe(pick.state)))
  }
 }finally{
  await browser.close()
 }
}finally{
 server.kill()
}
