import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Room} from './room.ts'
import {Router} from './router.ts'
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
 await new Promise(resolve=>setTimeout(resolve,150))
 assert.equal(router.metrics[0].ok,mode==='ok')
 while(s.tick<101)room.tick()
 assert.equal(s.last?.lane,mode==='ok'?'upper':mode==='manual'?undefined:'lower')
 router.close()
})
