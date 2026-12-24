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
