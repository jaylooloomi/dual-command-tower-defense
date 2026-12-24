import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Room} from './room.ts'
import {Router,adapters} from './router.ts'
import {setImmediate as nextTask} from 'node:timers/promises'

async function until(check:()=>boolean){
 for(let i=0;i<100&&!check();i++)await nextTask()
 assert(check())
}
for(const mode of [undefined,'Codex'])test('injected model stays isolated across replay, GAME_AGENT='+mode,async t=>{
 const saved=process.env.GAME_AGENT
 const configure=(value?:string)=>{
  if(value===undefined)delete process.env.GAME_AGENT
  else process.env.GAME_AGENT=value
 }
 t.after(()=>configure(saved))
 const factory=t.mock.method(adapters,'Codex',()=>{throw Error('unexpected factory call')})
 configure(mode)
 const room=new Room()
 const send=(type:string)=>assert(room.command('human',{type,roomId:room.s.roomId,commandId:crypto.randomUUID(),basedOnSeq:room.s.seq,expiresAtTick:room.s.tick+20}).ok)
 const router=new Router(room,{async turn(){return {lane:'upper',batchSize:1}}},adapters.Codex!)
 t.after(()=>router.close())
 for(const type of ['start','replay']){
  send(type)
  assert.equal(room.s.deadlineTick,100)
  router.update()
  await until(()=>room.s.plan?.lane==='upper')
  if(type==='start'){
   for(let i=0;i<10000&&room.s.phase==='playing';i++)room.tick()
   assert.equal(room.s.phase,'lost')
  }
 }
 assert.equal(factory.mock.callCount(),0)
 assert.equal(router.metrics.length,2)
})
test('deadline frees a stalled turn and late output cannot replace the new room plan',async t=>{
 t.mock.timers.enable({apis:['setTimeout']})
 const room=new Room()
 const send=(type:string)=>assert(room.command('human',{type,roomId:room.s.roomId,commandId:crypto.randomUUID(),basedOnSeq:room.s.seq,expiresAtTick:room.s.tick+20}).ok)
 let oldSignal:AbortSignal|undefined
 let finish:(decision:{lane:string,batchSize:number})=>void
 const late=new Promise<{lane:string,batchSize:number}>(resolve=>{finish=resolve})
 const router=new Router(room,{async turn(_,signal){
  if(!oldSignal){oldSignal=signal;return late}
  return {lane:'upper',batchSize:1}
 }})
 t.after(()=>router.close())
 send('start')
 router.update()
 await until(()=>!!oldSignal)
 t.mock.timers.tick(4999)
 assert(!oldSignal!.aborted)
 t.mock.timers.tick(1)
 assert(oldSignal!.aborted)
 await until(()=>router.metrics.length===1)
 assert(!router.active)
 const oldId=room.s.roomId
 send('retry');send('skip')
 assert.notEqual(room.s.roomId,oldId)
 router.update()
 await until(()=>router.metrics.length===2)
 assert.equal(room.s.plan?.lane,'upper')
 const seq=room.s.seq
 finish!({lane:'lower',batchSize:6})
 await nextTask()
 assert.equal(room.s.seq,seq)
 assert.equal(room.s.plan?.lane,'upper')
 assert.equal(room.s.plan?.batchSize,1)
 assert.deepEqual(router.metrics.map(m=>m.ok),[false,true])
})
for(const mode of ['ok','late','offline','manual'])test('MCP adapter fixture '+mode,async()=>{
 const room=new Room(),s=room.s
 room.command('human',{type:'start',roomId:s.roomId,commandId:'start',basedOnSeq:0,expiresAtTick:20})
 const router=new Router(room,{async turn(){
 if(mode==='offline')throw Error()
 if(mode==='late')for(let i=0;i<101;i++)room.tick()
 if(mode==='manual')room.command('human',{type:'takeover',roomId:s.roomId,commandId:'take',basedOnSeq:s.seq,expiresAtTick:20})
 return {lane:'upper',batchSize:2}
 }})
 router.update()
 for(let i=0;i<200&&!router.metrics.length;i++)await new Promise(resolve=>setTimeout(resolve,10))
 assert.equal(router.metrics.length,1)
 assert.equal(router.metrics[0].ok,mode==='ok')
 while(s.tick<101)room.tick()
 assert.equal(s.last?.lane,mode==='ok'?'upper':'lower')
 router.close()
})
test('suspend releases stalled turn and injected adapter survives retry',async()=>{
 const room=new Room()
 const send=(type:string)=>room.command('human',{type,roomId:room.s.roomId,commandId:crypto.randomUUID(),basedOnSeq:room.s.seq,expiresAtTick:50})
 send('start')
 let calls=0,factories=0
 const router=new Router(room,{async turn(){
   if(++calls===1)return new Promise<never>(()=>{})
   return {lane:'upper',batchSize:1}
 }},()=>{factories++;throw Error()})
 async function wait(check:()=>boolean){
   for(let i=0;i<100&&!check();i++)await new Promise(resolve=>setTimeout(resolve,10))
   assert(check())
 }
 router.update()
 await wait(()=>calls===1)
 router.suspend()
 await wait(()=>router.metrics.length===1)
 assert.equal(calls,1)
 router.update()
 await wait(()=>room.s.plan?.lane==='upper')
 send('retry');send('skip')
 router.update()
 await wait(()=>calls===3)
 assert.equal(factories,0)
 router.close()
})
import {advanceSession} from './session.ts'
test('offline windows run rules only, reconnect uses current state, expired session closes',async()=>{
 const room=new Room(),s=room.s
 room.command('human',{type:'start',roomId:s.roomId,commandId:'start',basedOnSeq:0,expiresAtTick:50})
 const calls:number[]=[]
 const router=new Router(room,{async turn(snapshot:any){
   calls.push(snapshot.tick)
   return {lane:'upper',batchSize:1}
 }})
 const session={room,router,ws:null as any,queue:[],until:60000,generation:0}
 for(let i=1;i<=300;i++)assert(advanceSession(session,i*50))
 assert.equal(s.last?.tick,280)
 assert.equal(router.metrics.length,0)
 assert.deepEqual(calls,[])
 session.ws={readyState:1,bufferedAmount:0,send(){}}
 advanceSession(session,15050)
 for(let i=0;i<200&&!router.metrics.length;i++)await new Promise(resolve=>setTimeout(resolve,10))
 assert.deepEqual(calls,[301])
 assert.equal(s.plan?.lane,'upper')
 session.ws=null
 assert(!advanceSession(session,75051))
 assert(router.closed)
})
