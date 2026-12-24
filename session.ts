import type {Room} from './room.ts'
import type {Router} from './router.ts'
import type WebSocket from 'ws'

type Session={
 room:Room
 router?:Router
 ws:WebSocket|null
 queue:{type:string}[]
 until:number
 generation:number
}

// Who may sit in a seat, decided from the first frame of a connection.
// - new: the key is unknown (never existed, or expired after 60 s); start a new room.
// - takeover: no generation was sent (a new tab, or a page reload); the seat moves to this socket.
// - resume: the generation matches; this is the same player reconnecting; the generation stays.
// - displaced: a generation was sent but it is stale; someone else already took the seat.
export type SeatClaim='new'|'takeover'|'resume'|'displaced'
export function claimSeat(session:{generation:number}|undefined,claimed:unknown):SeatClaim{
 if(!session)return 'new'
 if(typeof claimed!=='number')return 'takeover'
 return claimed===session.generation?'resume':'displaced'
}

// A takeover (a new tab or a reload) moves the seat to a new socket and starts a new generation.
// Commands queued by the previous holder are dropped, the same as on disconnect, so they cannot run for the new holder.
// Returns the previous socket, which the caller closes with 4001.
export function takeSeat(session:{generation:number,queue:unknown[],ws:WebSocket|null},ws:WebSocket){
 const previous=session.ws
 session.generation++
 session.queue.length=0
 session.ws=ws
 return previous
}

// A reconnect with the current generation keeps the generation and the queue; it only replaces the dead socket.
export function resumeSeat(session:{ws:WebSocket|null},ws:WebSocket){
 const previous=session.ws
 session.ws=ws
 return previous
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
