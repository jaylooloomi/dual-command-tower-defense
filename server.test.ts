import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from 'ws'

// A join frame of exactly `bytes` bytes (ASCII only, so characters equal bytes).
function frame(bytes:number){
 const base=JSON.stringify({resume:null,pad:''})
 const text=JSON.stringify({resume:null,pad:'x'.repeat(bytes-Buffer.byteLength(base))})
 assert.equal(Buffer.byteLength(text),bytes)
 return text
}

test('a 2048-byte frame is accepted; a 2049-byte frame disconnects only its sender and the server keeps running',{timeout:20000},async t=>{
 const port=String(25000+process.pid%20000)
 const host='127.0.0.1:'+port
 const server=spawn(process.execPath,['server.ts'],{env:{...process.env,RULES_ONLY:'1',PORT:port}})
 t.after(()=>{server.kill()})
 await once(server.stdout,'data')
 async function open(raw:string){
  const ws=new WebSocket('ws://'+host+'/play',{origin:'http://'+host})
  t.after(()=>ws.terminate())
  await once(ws,'open')
  ws.send(raw)
  const {key}=JSON.parse(String((await once(ws,'message'))[0]))
  return {ws,key}
 }
 const join=(resume='')=>open(JSON.stringify({resume}))
 const b=await join()
 const state=async()=>JSON.parse(String((await once(b.ws,'message'))[0]))
 const s=await state()
 b.ws.send(JSON.stringify({type:'start',commandId:'start',roomId:s.roomId,basedOnSeq:s.seq,expiresAtTick:20}))

 // Boundary: exactly 2048 bytes is accepted, so the server answers with a key.
 const a=await open(frame(2048))
 assert.ok(a.key,'a 2048-byte join must receive a key')

 // One byte more disconnects the sender only.
 a.ws.send(frame(2049))
 await once(a.ws,'close')
 assert.equal(server.exitCode,null,'server process must still be running')

 const restored=await join(a.key)
 assert.equal(restored.key,a.key)
 const live=await state()
 assert.equal(live.roomId,s.roomId)
 assert((await state()).tick>live.tick)
 const closed=once(b.ws,'close')
 const next=await join(b.key)
 const [code]=await closed
 assert.equal(code,4001,'displaced tab must stop reconnecting')
 assert.equal(next.key,b.key)
 const snapshot=async()=>JSON.parse(String((await once(next.ws,'message'))[0]))
 assert.equal((await snapshot()).roomId,s.roomId)
 assert((await snapshot()).tick>live.tick)
})

test('16 rooms fit and the 17th is refused; a lost room replays and returns to the briefing on the same connection',{timeout:120000},async t=>{
 const port=String(27000+process.pid%20000)
 const host='127.0.0.1:'+port
 // Fast ticks: 90 game seconds is 1800 ticks, a few seconds of wall time at this speed.
 const server=spawn(process.execPath,['server.ts'],{env:{...process.env,RULES_ONLY:'1',PORT:port,TEST_SPEED:'10'}})
 t.after(()=>{server.kill()})
 await once(server.stdout,'data')
 const sockets:WebSocket[]=[]
 t.after(()=>{for(const ws of sockets)ws.terminate()})
 const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms))
 async function until<T>(check:()=>T|undefined|false,label:string,ms=60000):Promise<T>{
  const end=Date.now()+ms
  while(Date.now()<end){const v=check();if(v)return v as T;await sleep(10)}
  throw new Error('timed out waiting for '+label)
 }
 // Keeps the latest room state and the join key that the server sends first.
 async function connect(){
  const ws=new WebSocket('ws://'+host+'/play',{origin:'http://'+host})
  sockets.push(ws)
  const client={ws,key:'',state:null as any,closed:false,seq:0}
  ws.on('message',data=>{const m=JSON.parse(String(data));if('key' in m)client.key=m.key;else client.state=m})
  ws.on('close',()=>{client.closed=true})
  await once(ws,'open')
  ws.send(JSON.stringify({resume:''}))
  await until(()=>client.key||client.closed,'join')
  return client
 }
 const command=(c:any,type:string,extra:object={})=>{
  c.seq++
  c.ws.send(JSON.stringify({type,commandId:type+c.seq,roomId:c.state.roomId,basedOnSeq:c.state.seq,expiresAtTick:c.state.tick+1000,...extra}))
 }

 const rooms:any[]=[]
 for(let i=0;i<16;i++){
  const c=await connect()
  assert.ok(c.key,'room '+(i+1)+' must be accepted')
  rooms.push(c)
 }
 for(const c of rooms)await until(()=>c.state,'first state')
 const refused=await connect().catch(()=>null)
 await until(()=>refused?.closed,'17th connection closed')
 assert.equal(refused?.key,'','the 17th room must not receive a key')

 const main=rooms[0]
 await until(()=>main.state?.phase==='ready','briefing')
 const ridgeBefore=main.state.ridge
 command(main,'start',{ridge:false})
 await until(()=>main.state.phase==='playing','playing')
 const loseWithoutTowers=async()=>{await until(()=>main.state.phase==='lost'||main.state.phase==='won','loss',90000);return main.state}
 assert.equal((await loseWithoutTowers()).phase,'lost')

 // Replay after a loss keeps the same connection and starts the same map again.
 command(main,'replay')
 await until(()=>main.state.phase==='playing','replay playing')
 assert.equal(main.ws.readyState,1)
 assert.equal(main.state.ridge,ridgeBefore)
 assert.equal((await loseWithoutTowers()).phase,'lost')

 // Lobby after a loss returns the same connection to the briefing, not a new room.
 command(main,'lobby')
 await until(()=>main.state.phase==='ready','lobby ready')
 assert.equal(main.ws.readyState,1,'the connection must stay open')
 assert.equal(main.state.ridge,ridgeBefore,'the same map must be kept')
 assert.equal(main.state.phase,'ready')
 for(const c of rooms.slice(1))assert.equal(c.ws.readyState,1,'other rooms must stay connected')
})
