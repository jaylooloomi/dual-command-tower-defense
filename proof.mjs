import {Room} from './room.ts'
import {Router,adapters} from './router.ts'
import {mkdirSync,writeFileSync} from 'node:fs'
if(process.env.GAME_AGENT!=='Codex')throw Error('Set GAME_AGENT=Codex to opt in to a live model request')
mkdirSync('test-results',{recursive:true})
const room=new Room(600),s=room.s
room.command('human',{type:'start',roomId:s.roomId,commandId:'start',basedOnSeq:0,expiresAtTick:20})

const router=new Router(room,adapters.Codex())
const before=s.plan
router.update()
const timer=setInterval(()=>{
 room.tick()
 if(s.tick===room.openingTicks){
 clearInterval(timer);router.close()
 const proof={before,metrics:router.metrics,last:s.last,events:s.events.slice(0,6)}
 console.log(proof)
 writeFileSync('test-results/codex.json',JSON.stringify(proof,null,2))
 if(!router.metrics[0]?.ok||s.last.batchSize!==2)process.exitCode=1
 }
},50)
