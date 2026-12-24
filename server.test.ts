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

// Seat rules over real sockets. Each test starts its own server.
async function startServer(t:any,env:Record<string,string>={}){
 const port=String(30000+Math.floor(Math.random()*20000))
 const host='127.0.0.1:'+port
 const server=spawn(process.execPath,['server.ts'],{env:{...process.env,RULES_ONLY:'1',PORT:port,...env}})
 t.after(()=>server.kill())
 await once(server.stdout,'data')
 return host
}
// Buffers every frame, so a reply or snapshot that arrives before it is awaited is not lost.
function client(host:string){
 const ws=new WebSocket('ws://'+host+'/play',{origin:'http://'+host})
 const inbox:any[]=[],waiters:((m:any)=>void)[]=[],closeWaiters:((c:number)=>void)[]=[]
 let code:number|undefined
 ws.on('message',d=>{const m=JSON.parse(String(d));const w=waiters.shift();if(w)w(m);else inbox.push(m)})
 ws.on('close',c=>{code=c;closeWaiters.splice(0).forEach(f=>f(c))})
 ws.on('error',()=>{})
 return {
  ws,
  opened:once(ws,'open'),
  next:():Promise<any>=>inbox.length?Promise.resolve(inbox.shift()):new Promise(r=>waiters.push(r)),
  closed:():Promise<number>=>code!==undefined?Promise.resolve(code):new Promise(r=>closeWaiters.push(r)),
 }
}
// Sends the first frame. Resolves with either the server's reply ({key,speed,generation}) or the close code.
async function connectAs(host:string,t:any,body:object){
 const c=client(host)
 t.after(()=>c.ws.terminate())
 await c.opened
 c.ws.send(JSON.stringify(body))
 const first=await Promise.race([c.next().then(reply=>({reply})),c.closed().then(code=>({code}))])
 return {c,...first} as {c:ReturnType<typeof client>,reply?:any,code?:number}
}
// Reads frames until a game snapshot matches.
async function snapshot(c:ReturnType<typeof client>,match:(s:any)=>boolean=()=>true){
 for(;;){
  const m=await c.next()
  if(m.phase!==undefined&&match(m))return m
 }
}
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms))

test('a takeover while the first tab is disconnected: its stale reconnect is displaced and the new holder keeps playing',{timeout:30000},async t=>{
 const host=await startServer(t)
 const A=await connectAs(host,t,{resume:''})
 assert.equal(A.reply.generation,0)
 const key=A.reply.key
 A.c.ws.terminate()
 await sleep(100)

 // No generation is sent, so this is a takeover and the generation moves on.
 const B=await connectAs(host,t,{resume:key})
 assert.equal(B.reply.key,key)
 assert.equal(B.reply.generation,1)

 // The first tab reconnects with its old generation: it must be displaced, not admitted.
 const A2=await connectAs(host,t,{resume:key,generation:0})
 assert.equal(A2.code,4001,'stale generation must be displaced')
 assert.equal(A2.reply,undefined)

 // The room only ticks once it is playing, so the new holder starts it first.
 const s1=await snapshot(B.c)
 B.c.ws.send(JSON.stringify({type:'start',commandId:'start',roomId:s1.roomId,basedOnSeq:s1.seq,expiresAtTick:s1.tick+200}))
 const playing=await snapshot(B.c,s=>s.phase==='playing')
 const s2=await snapshot(B.c,s=>s.phase==='playing')
 assert(s2.tick>playing.tick,'the room keeps ticking for the new holder')
 assert.equal(s2.roomId,s1.roomId)
 B.c.ws.send(JSON.stringify({type:'say',text:'B點',commandId:'say',roomId:playing.roomId,basedOnSeq:playing.seq,expiresAtTick:playing.tick+200}))
 await snapshot(B.c,s=>s.events.some((e:any)=>e.text==='你｜B點'))
})

test('a disconnected tab can resume twice with its generation, and lands in the same room',{timeout:30000},async t=>{
 const host=await startServer(t)
 const A=await connectAs(host,t,{resume:''})
 const {key,generation}=A.reply
 const before=await snapshot(A.c)
 A.c.ws.terminate()
 await sleep(100)

 const A2=await connectAs(host,t,{resume:key,generation})
 assert.equal(A2.reply.key,key)
 assert.equal(A2.reply.generation,generation,'a resume keeps the generation')
 assert.equal((await snapshot(A2.c)).roomId,before.roomId)
 A2.c.ws.terminate()
 await sleep(100)

 const A3=await connectAs(host,t,{resume:key,generation})
 assert.equal(A3.reply.key,key)
 assert.equal(A3.reply.generation,generation,'a second resume also keeps the generation')
 assert.equal((await snapshot(A3.c)).roomId,before.roomId)
})

test('an unknown key with an old generation starts a new room, not a displacement',{timeout:30000},async t=>{
 const host=await startServer(t)
 const B=await connectAs(host,t,{resume:'expired-key',generation:5})
 assert.equal(B.code,undefined,'an unknown key must not be closed with 4001')
 assert.notEqual(B.reply.key,'expired-key')
 assert.equal(B.reply.generation,0)
 await snapshot(B.c)
})

// Only the same origin and host may open a play socket. The server destroys the upgrade for anything else.
async function refused(host:string,headers:Record<string,string>){
 const ws=new WebSocket('ws://'+host+'/play',{headers})
 ws.on('error',()=>{})
 return new Promise<boolean>(resolve=>{
  ws.once('open',()=>{ws.terminate();resolve(false)})
  ws.once('error',()=>resolve(true))
  ws.once('close',()=>resolve(true))
 })
}
test('play sockets are accepted only from the local origin and host',{timeout:30000},async t=>{
 const host=await startServer(t)
 const port=host.split(':')[1]
 assert.equal(await refused(host,{}),true,'no Origin header must be refused')
 assert.equal(await refused(host,{origin:'http://evil.example'}),true,'a foreign Origin must be refused')
 assert.equal(await refused(host,{origin:'http://127.0.0.1:'+port,host:'evil.example'}),true,'a foreign Host must be refused')
 assert.equal(await refused(host,{origin:'http://127.0.0.1:'+port}),false,'the local origin must be accepted')
 assert.equal(await refused(host,{origin:'http://localhost:'+port}),false,'localhost must be accepted')
})
