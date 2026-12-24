import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from 'ws'

test('an oversized message disconnects only its sender; the server and other rooms keep running',{timeout:20000},async t=>{
 const port=String(25000+process.pid%20000)
 const host='127.0.0.1:'+port
 const server=spawn(process.execPath,['server.ts'],{env:{...process.env,RULES_ONLY:'1',PORT:port}})
 t.after(()=>{server.kill()})
 await once(server.stdout,'data')
 async function join(resume=''){
  const ws=new WebSocket('ws://'+host+'/play',{origin:'http://'+host})
  t.after(()=>ws.terminate())
  await once(ws,'open')
  ws.send(JSON.stringify({resume}))
  const {key}=JSON.parse(String((await once(ws,'message'))[0]))
  return {ws,key}
 }
 const a=await join(),b=await join()
 const state=async()=>JSON.parse(String((await once(b.ws,'message'))[0]))
 const s=await state()
 b.ws.send(JSON.stringify({type:'start',commandId:'start',roomId:s.roomId,basedOnSeq:s.seq,expiresAtTick:20}))
 a.ws.send('x'.repeat(2050))
 await once(a.ws,'close')
 const restored=await join(a.key)
 assert.equal(restored.key,a.key)
 const live=await state()
 assert.equal(live.roomId,s.roomId)
 assert((await state()).tick>live.tick)
 assert.equal(server.exitCode,null,'server process must still be running')
 const closed=once(b.ws,'close')
 const next=await join(b.key)
 const [code]=await closed
 assert.equal(code,4001,'displaced tab must stop reconnecting')
 assert.equal(next.key,b.key)
 const snapshot=async()=>JSON.parse(String((await once(next.ws,'message'))[0]))
 assert.equal((await snapshot()).roomId,s.roomId)
 assert((await snapshot()).tick>live.tick)
})
