export type Cue='gun'|'slow'|'blast'|'pulse'|'core'
export type Snapshot={
 roomId:string,tick:number,hp:number,skillReady:number,
 towers:{type:'gun'|'slow'|'blast',shot:number,hit?:{x:number}}[]
}

export function changes(previous:Snapshot|undefined,state:Snapshot){
 const events:{cue:Cue,pan:number}[]=[]
 if(!previous||previous.roomId!==state.roomId||previous.tick>=state.tick||state.tick-previous.tick>5)return events
 if(state.hp<previous.hp)events.push({cue:'core',pan:.88})
 if(state.skillReady>previous.skillReady)events.push({cue:'pulse',pan:0})
 for(const tower of state.towers){
  if(tower.hit&&tower.shot>previous.tick&&tower.shot<=state.tick)
   events.push({cue:tower.type,pan:Math.max(-1,Math.min(1,tower.hit.x/500-1))})
 }
 return events
}
