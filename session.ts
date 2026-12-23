import type {Room} from './room.ts'
import type {Router} from './router.ts'
import type WebSocket from 'ws'

type Session={
 room:Room
 router?:Router
 ws:WebSocket|null
 queue:{type:string}[]
 until:number
}

export function advanceSession(session:Session,now:number){
 const {room,router,ws,queue}=session
 const live=ws?.readyState===1
 if(live)session.until=now+60000
 if(now>session.until){
  router?.close()
  return false
 }
 for(const command of queue.splice(0).sort((a,b)=>Number(b.type==='takeover')-Number(a.type==='takeover'))){
  room.command('human',command)
 }
 room.tick()
 if(live){
  router?.update()
  if(ws.bufferedAmount<64000)ws.send(JSON.stringify(room.s))
 }else router?.suspend()
 return true
}
