import {Room} from './room.ts'
import {Router,adapters} from './router.ts'
import {writeFileSync} from 'node:fs'
process.env.GAME_AGENT='Codex'
const room=new Room(),s=room.s
room.command('human',{type:'start',roomId:s.roomId,commandId:'start',basedOnSeq:0,expiresAtTick:20})

const router=new Router(room,adapters.Codex())
const before=s.plan
router.update()
const timer=setInterval(()=>{
 room.tick();router.update()
 if(s.tick===600){
 clearInterval(timer);router.close()
 const proof={before,metrics:router.metrics,last:s.last,events:s.events.slice(0,6)}
 console.log(proof)
 writeFileSync('evidence/codex.json',JSON.stringify(proof,null,2))
 if(!router.metrics[0]?.ok||s.last.batchSize!==2)process.exitCode=1
 }
},50)
