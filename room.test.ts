import {Room} from './room.ts'
import assert from 'node:assert/strict'
import {test} from 'node:test'
function fixture(){
 const room=new Room()
 const s=room.s
 const packet=(type:string,args={})=>({roomId:s.roomId,commandId:crypto.randomUUID(),expiresAtTick:s.tick+200,basedOnSeq:s.seq,type,...args})
 const human=(type:string,args={})=>assert.deepEqual(room.command('human',packet(type,args)),{ok:true})
 const advance=(n:number)=>{for(let i=0;i<n;i++)room.tick()}
 human('start')
 return {room,s,packet,human,advance}
}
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
 advance(100)
 assert.equal(s.last,null)
 human('auto')
 advance(10000)
 assert.equal(s.phase,'lost')
 human('replay')
 assert.notEqual(room.s.roomId,s.roomId)
 assert(!agent(gate()))
})
test('five-wave win and balance',()=>{
 const {s,human,advance}=fixture()
 human('build',{slot:0,tower:'gun'})
 human('build',{slot:1,tower:'blast'})
 for(let i=0;i<12000&&s.phase==='playing';i++){
  if(!s.towers[2]&&s.money>=70)human('build',{slot:2,tower:'slow'})
  const tower=s.towers.find(t=>t.level===1)??s.towers.find(t=>t.level===2)
  if(tower&&s.money>=tower.level*60)human('upgrade',{slot:tower.slot})
  advance(1)
 }
 console.log({wave:s.wave,seconds:s.tick/20,kills:s.kills,hp:s.hp})
 assert.equal(s.phase,'won')
 assert(s.tick>=6000&&s.tick<=9600)
})
