// Start and length in seconds in the mono 48 kHz sound bank.
export const cues={
 gun:[0,.5],
 slow:[.6,.8],
 blast:[1.5,1.25],
 pulse:[2.9,2],
 core:[5.1,.6]
} as const
type Cue=keyof typeof cues
type Snapshot={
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

export function combatAudio(slider:HTMLInputElement){
 let ctx:AudioContext|undefined,master:GainNode,bank:AudioBuffer|undefined
 let loading:Promise<void>|undefined,previous:Snapshot|undefined
 let preview=false,lastPreview=-Infinity
 const playing=new Set<AudioBufferSourceNode>()
 slider.value=localStorage.volume||'0'
 const volume=()=>Number(slider.value)/100
 function stop(){
  for(const source of playing)source.stop()
  playing.clear()
 }
 function play(cue:Cue,pan:number){
  if(!ctx||!bank||!volume()||document.hidden)return
  const source=ctx.createBufferSource()
  source.buffer=bank
  const stereo=ctx.createStereoPanner()
  stereo.pan.value=pan
  source.connect(stereo).connect(master)
  const [start,length]=cues[cue]
  source.onended=()=>{playing.delete(source);source.disconnect();stereo.disconnect()}
  playing.add(source)
  source.start(0,start,length)
 }
 function audition(){
  if(!preview||!bank)return
  preview=false
  if(performance.now()-lastPreview<350)return
  lastPreview=performance.now()
  play('gun',0)
 }
 function unlock(){
  if(!volume()||!window.AudioContext)return
  if(!ctx){
   ctx=new AudioContext()
   master=ctx.createGain()
   master.gain.value=volume()*.68
   const limiter=ctx.createDynamicsCompressor()
   limiter.threshold.value=-12
   limiter.knee.value=6
   limiter.ratio.value=8
   master.connect(limiter).connect(ctx.destination)
  }
  if(ctx.state==='suspended')void ctx.resume().catch(()=>{})
  if(loading||bank)return
  loading=fetch('/combat.wav').then(response=>{
   if(!response.ok)throw Error('Audio unavailable')
   return response.arrayBuffer()
  }).then(data=>ctx!.decodeAudioData(data)).then(decoded=>{
   bank=decoded
   slider.title=''
   audition()
  }).catch(()=>{
   preview=false
   slider.title='戰鬥音效載入失敗，請再調整音量重試'
  }).finally(()=>{loading=undefined})
 }
 slider.oninput=()=>{
  localStorage.volume=slider.value
  unlock()
  if(ctx)master.gain.setTargetAtTime(volume()*.68,ctx.currentTime,.012)
  preview=volume()>0
  if(!preview)stop()
  else audition()
 }
 window.addEventListener('pointerdown',unlock)
 window.addEventListener('keydown',unlock)
 document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()})
 return (state:Snapshot)=>{
  if(previous?.roomId!==state.roomId)stop()
  if(bank&&volume())for(const {cue,pan} of changes(previous,state))play(cue,pan)
  previous=state
 }
}
