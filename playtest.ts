/** Local opt-in playtest log. Random per-run IDs only. No chat or uploads. */
export function recorder(){
 const phone=new URLSearchParams(location.search).get('playtest')==='phone'
 const status=document.createElement('p')
 if(phone)document.querySelector('main')!.append(status)
 const save=document.createElement('button')
 save.textContent='匯出本機測試紀錄'
 document.querySelector('main')!.append(save)
 save.disabled=true
 const sessions:any[]=[]
 let readySeen=false,transferred=false
 let current:any,previous=0,id=''
 function frame(now:number){
  if(transferred)return
  if(current&&!current.ended&&!document.hidden){
   if(previous)current.frames.push(now-previous)
   previous=now
  }else previous=0
  requestAnimationFrame(frame)
 }
 document.addEventListener('visibilitychange',()=>{previous=0})
 requestAnimationFrame(frame)
 function action(e:Event){
  if(!transferred&&current&&!current.ended&&e.target!==save&&e.isTrusted&&!(e instanceof KeyboardEvent&&e.repeat))current.inputs++
 }
 document.addEventListener('pointerdown',action)
 document.addEventListener('keydown',action)
 save.onclick=()=>{
  const summary=sessions.map(({frames,...info})=>{
   const sorted=frames.slice().sort((a:number,b:number)=>a-b)
   return {...info,frames:sorted.length,p95:sorted[Math.ceil(sorted.length*.95)-1]??null}
  })
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify(summary,null,2)],{type:'application/json'}))
  a.download='station-playtest-'+current.sampleId.slice(0,6)+'.json'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),5000)
 }
 return (s:any,speed:number)=>{
  if(!s){
   transferred=true
   if(phone)status.textContent='分頁已移交，量測已停止。可匯出移交前的紀錄。'
   return
  }
  if(s.phase==='ready'){readySeen=true;return}
  if(s.roomId!==id){
   const newMatch=readySeen||!!current
   id=s.roomId
   previous=0
   save.disabled=false
   current={sampleId:crypto.randomUUID(),speed,firstTick:s.tick,automated:navigator.webdriver,fromStart:newMatch,
    width:innerWidth,height:innerHeight,ridge:s.ridge,inputs:0,frames:[],built:false,rerouted:false}
   sessions.push(current)
  }
  current.built ||= s.towers.length>0
  current.rerouted=s.playerReroutes>0
  current.playerReroutes=s.playerReroutes
  current.wave=s.wave
  current.tick=s.tick
  current.ended=s.phase!=='playing'
  current.phase=s.phase
  if(phone){
   const text='第 '+sessions.length+' 局　'+speed+' 倍速　操作 '+current.inputs+' / 100　'+(current.ended?'已結算，請匯出':'量測中')
   if(status.textContent!==text)status.textContent=text
  }
 }
}
