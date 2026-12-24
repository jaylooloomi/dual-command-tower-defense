import {Room} from './room.ts'
import assert from 'node:assert/strict'
import {test} from 'node:test'
function fixture(ridge=false){
 const room=new Room()
 const s=room.s
 const packet=(type:string,args={})=>({roomId:s.roomId,commandId:crypto.randomUUID(),expiresAtTick:s.tick+200,basedOnSeq:s.seq,type,...args})
 const human=(type:string,args={})=>assert.deepEqual(room.command('human',packet(type,args)),{ok:true})
 const advance=(n:number)=>{for(let i=0;i<n;i++)room.tick()}
 human('start',{ridge})
 return {room,s,packet,human,advance}
}
test('count only executed player changes, including manual control',()=>{
 const {s,human,advance}=fixture()
 human('say',{text:'上路'})
 human('say',{text:'下路'})
 advance(100)
 assert.equal(s.playerReroutes,0)
 human('takeover')
 human('plan_release',{lane:'upper',batchSize:1,waveId:1,executeAtTick:120})
 assert.equal(s.playerReroutes,0)
 advance(20)
 assert.equal(s.playerReroutes,1)
 human('auto')
 human('say',{text:'上路'})
 advance(200)
 assert.equal(s.playerReroutes,2)
})
test('a route change followed by takeover is compared with the original batch plan',()=>{
 for(const lane of ['lower','upper']){
  const {s,human,advance}=fixture()
  assert.equal(s.plan?.lane,'lower')
  human('say',{text:'上路'})
  human('takeover')
  human('plan_release',{lane,batchSize:1,waveId:1,executeAtTick:20})
  advance(20)
  assert.equal(s.last?.lane,lane)
  assert.equal(s.playerReroutes,lane==='lower'?0:1)
 }
})
test('manual fallback releases only the remaining enemy at the unchanged deadline',()=>{
 const {s,human,advance}=fixture()
 human('takeover')
 for(const count of [6,6,3]){
  human('plan_release',{lane:'upper',batchSize:count,waveId:1,executeAtTick:s.tick+1})
  advance(1)
 }
 assert.equal(s.remaining,1)
 advance(199)
 assert.equal(s.remaining,1)
 advance(1)
 assert.deepEqual(s.last,{lane:'lower',batchSize:1,tick:203})
 assert.equal(s.remaining,0)
})
test('autonomous gate, change plan and lock released lane',()=>{
 const {s,human,advance}=fixture()
 assert.equal(s.plan?.lane,'lower')
 advance(100)
 assert.equal(s.last?.tick,100)
 assert.equal(s.enemies.length,4)
 human('build',{slot:0,tower:'slow'})
 assert.equal(s.plan?.batchSize,5)
 human('say',{text:'上路先少量'})
 assert.equal(s.plan?.batchSize,2)
 advance(180)
 assert.equal(s.last?.lane,'upper')
 assert.equal(s.enemies[0].lane,'lower')
})
test('role, replay, duplicate, stale plan, invalid size, takeover',()=>{
 const {room,s,packet,human,advance}=fixture()
 const gate=()=>packet('plan_release',{waveId:1,lane:'upper',batchSize:1,executeAtTick:90})
 const agent=(cmd:unknown)=>room.command('agent',cmd).ok
 assert(!agent(packet('build',{slot:0,tower:'gun'})))
 assert.equal(s.money,180)
 assert(!agent({...gate(),batchSize:0}))
 const prev=gate()
 human('say',{text:'少放'})
 assert(!agent(prev))
 const good=gate()
 assert(agent(good))
 assert(!agent(good))
 assert(!agent({...gate(),expiresAtTick:s.tick}))
 human('takeover')
 assert(!agent(gate()))
 advance(99)
 assert.equal(s.last,null)
 human('auto')
 advance(10000)
 assert.equal(s.phase,'lost')
 human('replay')
 assert.notEqual(room.s.roomId,s.roomId)
 assert(!agent(gate()))
})
// Both maps share one balance check. Ridge towers go on the lower-lane pads in reverse order (2, 1, 0), which is the placement that wins there.
for(const ridge of [false,true])test('five-wave win and balance on '+(ridge?'暮光裂谷':'極地中繼站'),()=>{
 const {s,human,advance}=fixture(ridge)
 const [first,second,third]=ridge?[2,1,0]:[0,1,2]
 human('build',{slot:first,tower:'gun'})
 human('build',{slot:second,tower:'blast'})
 for(let i=0;i<12000&&s.phase==='playing';i++){
  if(!s.towers[2]&&s.money>=70)human('build',{slot:third,tower:'slow'})
  const tower=s.towers.find(t=>t.level===1)??s.towers.find(t=>t.level===2)
  if(tower&&s.money>=tower.level*60)human('upgrade',{slot:tower.slot})
  advance(1)
 }
 console.log({ridge,wave:s.wave,seconds:s.tick/20,kills:s.kills,hp:s.hp})
 assert.equal(s.phase,'won')
 assert.equal(s.wave,5)
 assert(s.tick>=6000&&s.tick<=9600)
})
test('rapid player orders share a batch, but not a new release or change of control',()=>{
 const {room,s,packet,advance,human}=fixture()
 const orders=['走上路','走下路','少放','走上路'].map(text=>packet('say',{text}))
 const expiredBatch=packet('say',{text:'走上路'})
 const staleAgent=packet('plan_release',{waveId:1,lane:'lower',batchSize:1,executeAtTick:100})
 for(const order of orders)assert(room.command('human',order).ok)
 assert.equal(s.plan?.lane,'upper')
 assert.equal(s.plan?.batchSize,2)
 assert.equal(room.command('human',orders[3]).reason,'重複指令')
 assert.equal(room.command('agent',staleAgent).reason,'局面已更新')
 advance(100)
 assert.deepEqual(s.last,{tick:100,lane:'upper',batchSize:2})
 assert.equal(s.playerReroutes,1)
 assert.equal(room.command('human',expiredBatch).reason,'局面已更新')
 const beforeTakeover=packet('say',{text:'走上路'})
 human('takeover')
 human('auto')
 assert.equal(room.command('human',beforeTakeover).reason,'局面已更新')
})
test('switching control preserves the batch deadline',()=>{
 const {s,human,advance}=fixture()
 for(let i=0;i<9;i++){
  advance(11)
  human(i%2?'auto':'takeover')
  assert.equal(s.deadlineTick,100)
 }
 advance(1)
 assert.equal(s.last?.tick,100)
 assert.equal(s.last?.batchSize,2)
})
test('manual release ends guided waiting, retry retains configured delay',()=>{
 const room=new Room(600)
 const send=(type:string,args={})=>assert(room.command('human',{type,...args,roomId:room.s.roomId,commandId:crypto.randomUUID(),basedOnSeq:room.s.seq,expiresAtTick:room.s.tick+50}).ok)
 send('start',{guided:true})
 for(let i=0;i<650;i++)room.tick()
 assert.equal(room.s.deadlineTick,1250)
 send('takeover')
 assert.equal(room.s.guided,false)
 send('plan_release',{waveId:1,lane:'upper',executeAtTick:655,batchSize:2})
 for(let i=0;i<5;i++)room.tick()
 assert.equal(room.s.last?.tick,655)
 send('retry')
 assert.equal(room.s.deadlineTick,600)
})
test('pulse duration survives slow hit and damaged armor takes priority',()=>{
 const {s,human,advance}=fixture()
 human('build',{slot:0,tower:'slow'})
 s.enemies=[
  {id:1,lane:'lower',hp:145,max:145,p:.34,slow:0},
  {id:2,heavy:true,lane:'lower',hp:100,max:217.5,p:.29,slow:0}
 ]
 human('cast_skill',{lane:'lower'})
 human('set_priority',{priority:'strong'})
 advance(1)
 assert.equal(s.towers[0].target,2)
 assert.equal(s.enemies[1].slow,90)
 human('set_priority',{priority:'first'})
 advance(15)
 assert.equal(s.towers[0].target,1)
})
test('armor priority follows class then progress even if HP scaling changes',()=>{
 const {s,human,advance}=fixture()
 human('build',{slot:0,tower:'gun'})
 human('set_priority',{priority:'strong'})
 const base={lane:'lower' as const,hp:200,max:200,slow:0}
 s.enemies=[
  {...base,id:1,p:.35,max:999},
  {...base,id:2,p:.30,heavy:true,max:400},
  {...base,id:3,p:.32,heavy:true},
  {...base,id:4,p:.28,boss:true}
 ]
 advance(1)
 assert.equal(s.towers[0].target,4)
 s.enemies.pop()
 advance(10)
 assert.equal(s.towers[0].target,3)
})
test('slow hit preserves a longer pulse, then extends it when the tower lasts longer',()=>{
 const {s,human,advance}=fixture()
 human('build',{slot:0,tower:'slow'})
 s.tick=475
 s.deadlineTick=s.plan!.executeAtTick=600
 s.enemies=[{id:1,lane:'lower',hp:145,max:145,p:.25,slow:0}]
 human('cast_skill',{lane:'lower'})
 advance(1)
 assert.equal(s.towers[0].shot,476)
 assert.equal(s.enemies[0].slow,565)
 advance(53)
 s.towers[0].shot=515 // Arrange the next 15-tick cooldown to expire at 530.
 advance(1)
 assert.equal(s.towers[0].shot,530)
 assert.equal(s.enemies[0].slow,580)
})
import {pads,position,routes,ridge} from './geometry.ts'
for(const second of [false,true])for(const lane of ['upper','lower'] as const){
 test('every waypoint '+lane+' ridge='+second,()=>{
  const points=(second?ridge:routes)[lane]
  const lengths=points.slice(1).map(([x,y],i)=>Math.hypot(x-points[i][0],y-points[i][1]))
  const total=lengths.reduce((a,b)=>a+b,0)
  let distance=0
  points.forEach(([x,y],i)=>{
   const point=position(lane,distance/total,second)
   assert(Math.hypot(point.x-x,point.y-y)<1e-6)
   distance+=lengths[i]||0
  })
  assert.deepEqual(points[0],[198,330])
  assert.deepEqual(points.at(-1),[850,330])
 })
}
test('opening tolerates misplaced tower on each map',()=>{
 for(const ridge of [false,true]){
  const {s,human,advance}=fixture(ridge)
  assert.equal(s.ridge,ridge)
  human('build',{slot:5,tower:'gun'})
  human('build',{slot:0,tower:'blast'})
  advance(1600)
  assert(s.wave>1&&s.hp>0)
 }
})
test('map flag survives retry and replay, and old start messages mean the first map',()=>{
 const {room,advance}=fixture(true)
 // retry replaces the room state, so build packets from the live state each time
 const send=(type:string)=>assert.deepEqual(room.command('human',{type,roomId:room.s.roomId,commandId:crypto.randomUUID(),expiresAtTick:room.s.tick+200,basedOnSeq:room.s.seq}),{ok:true})
 send('retry')
 assert.equal(room.s.ridge,true)
 room.s.hp=0
 advance(1)
 assert.equal(room.s.phase,'lost')
 send('replay')
 assert.equal(room.s.ridge,true)
 const legacy=new Room()
 assert.deepEqual(legacy.command('human',{type:'start',roomId:legacy.s.roomId,commandId:'legacy',basedOnSeq:0,expiresAtTick:20}),{ok:true})
 assert.equal(legacy.s.ridge,false)
})
// A command built from the room's live state, so it still works after a reset replaced the state object
const send=(room:Room,role:'human'|'agent',type:string,args={})=>room.command(role,{type,roomId:room.s.roomId,commandId:crypto.randomUUID(),expiresAtTick:room.s.tick+200,basedOnSeq:room.s.seq,...args})
test('lobby returns a won or lost room to the briefing on the same map, then either map can start',()=>{
 for(const outcome of ['lost','won'] as const){
  const room=new Room()
  assert.equal(send(room,'human','start',{ridge:true}).ok,true)
  const s=()=>room.s
  if(outcome==='lost'){
   room.s.hp=0
   room.tick()
  }else{
   send(room,'human','build',{slot:2,tower:'gun'})
   send(room,'human','build',{slot:1,tower:'blast'})
   for(let i=0;i<12000&&room.s.phase==='playing';i++){
    if(!room.s.towers[2]&&room.s.money>=70)send(room,'human','build',{slot:0,tower:'slow'})
    const tw=room.s.towers.find(t=>t.level===1)??room.s.towers.find(t=>t.level===2)
    if(tw&&room.s.money>=tw.level*60)send(room,'human','upgrade',{slot:tw.slot})
    room.tick()
   }
  }
  assert.equal(s().phase,outcome)
  assert.equal(send(room,'agent','lobby').ok,false,'agent cannot send lobby')
  assert.equal(send(room,'human','lobby').ok,true)
  assert.equal(s().phase,'ready')
  assert.equal(s().ridge,true)
  assert.equal(s().hp,20)
  assert.equal(s().wave,1)
  assert.equal(s().towers.length,0)
  assert.equal(s().enemies.length,0)
  assert.equal(s().money,180)
  assert.equal(send(room,'human','start',{ridge:false}).ok,true)
  assert.equal(s().ridge,false)
  assert.equal(s().phase,'playing')
  assert.equal(send(room,'human','lobby').ok,false,'lobby during a fight is rejected')
 }
})
test('rule mode loses on 暮光裂谷 without towers',()=>{
 const {s,advance}=fixture(true)
 advance(12000)
 assert.equal(s.phase,'lost')
})

test('progress window opens at the tick the gate opens, not at the start of the match',()=>{
 const {s,advance}=fixture()
 assert.equal(s.openedTick,0)
 advance(100)
 // The planned release at tick 100 opens the next gate from that tick.
 assert.ok(s.remaining<16)
 assert.equal(s.openedTick,s.tick)
 assert.equal(s.openedTick,100)
})
test('takeover and handback keep the progress window start',()=>{
 const {s,human,advance}=fixture()
 advance(40)
 const opened=s.openedTick
 human('takeover')
 advance(10)
 assert.equal(s.openedTick,opened)
 human('auto')
 advance(10)
 assert.equal(s.openedTick,opened)
})
test('tutorial waiting moves the progress window start with the tick',()=>{
 const room=new Room()
 const s=room.s
 const packet=(type:string,args={})=>({roomId:s.roomId,commandId:crypto.randomUUID(),expiresAtTick:s.tick+200,basedOnSeq:s.seq,type,...args})
 assert.deepEqual(room.command('human',packet('start',{ridge:false,guided:true})),{ok:true})
 for(let i=0;i<50;i++){
  room.tick()
  assert.equal(s.openedTick,s.tick)
 }
 assert.equal(s.openedTick,50)
})
// Targeting checks for wave 5, when the icebreaker arrives. Ranges and cooldowns copy the weapon table in room.ts.
const RANGE={gun:180,slow:165,blast:145} as Record<string,number>
const DELAY={gun:10,slow:15,blast:30} as Record<string,number>
const armorRank=(e:{heavy?:boolean,boss?:boolean})=>e.boss?2:e.heavy?1:0
function economy(s:{towers:{slot:number,level:number}[],money:number},human:(type:string,args?:object)=>void){
 if(!s.towers.some(t=>t.slot===2)&&s.money>=70)human('build',{slot:2,tower:'slow'})
 const tower=s.towers.find(t=>t.level===1)??s.towers.find(t=>t.level===2)
 if(tower&&s.money>=tower.level*60)human('upgrade',{slot:tower.slot})
}
// Plays the normal wave 1 to 4 economy until wave 5 starts. Nothing is placed by hand on the field.
function reachWaveFive(priority:'first'|'strong'){
 const {s,human,advance}=fixture(false)
 human('set_priority',{priority})
 human('build',{slot:0,tower:'gun'})
 human('build',{slot:1,tower:'blast'})
 for(let i=0;i<12000&&s.wave<5&&s.phase==='playing';i++){economy(s,human);advance(1)}
 assert.equal(s.wave,5)
 return {s,human,advance}
}
// Checks every tower shot against the rule after each tick. A tower that is ready with an enemy in range must fire,
// and the enemy it picks must be the best one in range by the current priority.
function checkTargeting(priority:'first'|'strong'){
 const {s,human,advance}=reachWaveFive(priority)
 const stats={sawBoss:false,bossTargets:0,plainFires:0}
 const beats=(o:{p:number,heavy?:boolean,boss?:boolean},c:{p:number,heavy?:boolean,boss?:boolean})=>
  priority==='first'?o.p>c.p:armorRank(o)>armorRank(c)||(armorRank(o)===armorRank(c)&&o.p>c.p)
 for(let i=0;i<12000&&s.phase==='playing';i++){
  economy(s,human)
  const shots=s.towers.map(t=>t.shot)
  advance(1)
  assert.equal(s.priority,priority,'the priority mode must not change by itself')
  if(s.enemies.some(e=>e.boss))stats.sawBoss=true
  s.towers.forEach((t,k)=>{
   const inRange=s.enemies.filter(e=>e.p>=0&&e.hp>0&&Math.hypot(position(e.lane,e.p,s.ridge).x-pads[t.slot].x,position(e.lane,e.p,s.ridge).y-pads[t.slot].y)<=RANGE[t.type])
   const ready=s.tick-shots[k]>=DELAY[t.type]
   if(ready&&inRange.length)assert.equal(t.shot,s.tick,'a ready tower with an enemy in range must fire')
   if(t.shot!==s.tick)return
   const chosen=s.enemies.find(e=>e.id===t.target)
   if(!chosen)return // killed or breached on this tick, so the target was already picked
   assert(!inRange.some(o=>beats(o,chosen)),'a better target was in range')
   if(priority==='strong'&&armorRank(chosen)>0)stats.bossTargets++
   if(priority==='strong'&&inRange.every(o=>armorRank(o)===0))stats.plainFires++
  })
 }
 assert.equal(stats.sawBoss,true,'the icebreaker must appear in wave 5')
 return stats
}
test('focus front keeps front-first targeting after the icebreaker arrives',()=>{
 checkTargeting('first')
})
test('focus armor targets armor in range first and keeps firing at plain enemies when no armor is in range',()=>{
 const stats=checkTargeting('strong')
 assert(stats.bossTargets>0,'the icebreaker or heavy armor must be targeted when in range')
 assert(stats.plainFires>0,'towers must keep firing at plain enemies when no armor is in range')
})
