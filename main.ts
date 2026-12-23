import {combatAudio} from './sound'
import {recorder} from './playtest'
import {mount} from './map'
const $=(id:string)=>document.getElementById(id) as any
const set=(id:string,t:any)=>{if($(id).textContent!==String(t))$(id).textContent=t}
let s:any,ws:WebSocket,selected:number|null=null,type='gun',skip=false,voice=false,previous='',key=''
const names:any={gun:'單體塔',slow:'減速塔',blast:'範圍塔'}
const lane=(l:string)=>l==='upper'?'上路':'下路'
function send(type:string,data={}){
 if(!s||ws.readyState!==1)return
 ws.send(JSON.stringify({type,...data,commandId:crypto.randomUUID(),roomId:s.roomId,basedOnSeq:s.seq,expiresAtTick:s.tick+60}))
}
function pad(id:number){
 preview=null
 if(s?.phase!=='playing')return
 if(s.towers.some((t:any)=>t.slot===id)){selected=selected===id?null:id}
 else{selected=null;send('build',{slot:id,tower:type})}
 draw()
}
let preview:number|null=null
const compact=matchMedia('(max-width: 1050px)')
const controls=$('take').parentElement
const manual=$('manual')
function layout(){
 if(compact.matches){
  $('map').after(controls,manual)
  $('guide').after($('plan'),$('reason'),$('quick'),$('last'))
 }else{
  const form=document.querySelector('form')!
  form.before($('plan'),$('reason'),$('last'),$('quick'))
  form.after(controls,manual)
 }
}
compact.onchange=layout
layout()
$('sector').onchange=draw
$('reduce').checked=localStorage.motion?localStorage.motion==='low':matchMedia('(prefers-reduced-motion: reduce)').matches
$('reduce').onchange=()=>{localStorage.motion=$('reduce').checked?'low':'full';draw()}
const sounds=combatAudio($('volume'))
const display=mount($('map'),pad)
window.addEventListener('keydown',e=>{
 if(!s||e.repeat||e.isComposing||e.ctrlKey||e.metaKey||e.altKey)return
 if(e.target instanceof HTMLSelectElement||
    e.target instanceof HTMLInputElement&&!['checkbox','range'].includes(e.target.type))return
 if(e.key==='Escape'){selected=preview=null;draw();return}
 if(e.code.startsWith('Digit')&&/^[1-8]$/.test(e.code.slice(-1))){
  const id=Number(e.code.slice(-1))-1
  if(e.shiftKey){selected=null;preview=id;draw()}
  else{preview=null;pad(id)}
 }
})
function draw(){
 if(!s)return
 const readyScreen=s.phase==='ready'
 if(!readyScreen)$('sector').value=s.ridge?'ridge':'ice'
 $('sector').disabled=!readyScreen
 const ridge=$('sector').value==='ridge'
 set('station',ridge?'STATION 08':'STATION 07')
 display({...s,ridge,skip,weapon:type,preview,reduced:$('reduce').checked},selected)
 sounds(s)
 const ready=s.phase==='ready',live=s.phase==='playing',p=s.plan,l=s.last,t=s.towers.find((v:any)=>v.slot===selected)
 const pending=live&&s.remaining>0
 $('take').disabled=$('lane').disabled=$('priority').disabled=!live
 $('power').disabled=!live||s.powerReady>s.tick
 $('skill').disabled=!live||s.skillReady>s.tick||!s.enemies.some((e:any)=>e.p>=0&&e.lane===$('lane').value)
 for(const b of $('quick').children)b.disabled=!pending
 $('msg').disabled=!live
 document.querySelector<HTMLButtonElement>('form button')!.disabled=!live
 const size=$('size'),max=Math.min(6,s.remaining)
 if(pending&&Number(size.max)!==max){
  size.max=String(max)
  if(+size.value>max)size.value=String(max)
 }
 size.disabled=!pending
 $('release').disabled=!pending||!size.value||!size.validity.valid
 skip=!s.guided;const tutorial=live&&!skip&&(s.tick<600||!l);$('retry').hidden=!live||s.wave!==1
 $('start').hidden=!ready;$('replay').hidden=ready||live;$('skip').hidden=!tutorial
 set('wave','0'+s.wave+' / 05');set('money','⬡ '+s.money);set('hp',s.hp+'/20')
 set('hint',ready?'守住核心，撐過五波攻勢。':!live?(s.phase==='won'?'防守成功':'核心失守')+' · 擊破 '+s.kills+' 隻':s.manual&&s.remaining?'手動控閘，請在倒數結束前放行。':t?'塔位 '+(selected!+1)+'　'+names[t.type]+' Lv.'+t.level:tutorial?(!s.towers.length?'點亮點或按 1 蓋塔，班長才放行。':!l?'建塔完成。倒數結束前按「走上路」或「走下路」改路。':'下一批試「少放」或「走上路」。'):['','點 ＋ 建造，點塔升級','上路較長，可改路爭取時間','喊「少放」分散火力壓力','選路調電強化火力','敵人逼近時用脈衝救場'][s.wave])
 set('status',s.manual?'已接管':s.agentStatus||'規則備援')
 set('plan',ready?'首波預告　下路先行':!live?'作戰結束':p?(!s.manual&&s.guided&&!s.towers.length&&!l?'建塔後　':'計畫　')+lane(p.lane)+' × '+p.batchSize+'　／　'+Math.ceil((p.executeAtTick-s.tick)/20)+' 秒':s.manual&&s.remaining?'手動排程　剩 '+Math.ceil((s.deadlineTick-s.tick)/20)+' 秒':'本波已放完 · 清除殘敵')
 set('last',l?'━ 已放行　'+lane(l.lane)+' × '+l.batchSize+'　T+'+l.tick:'等待首次放行')
 set('take',s.manual?'交還班長':'接管閘門')
 $('manual').hidden=!s.manual;$('quick').hidden=s.manual
 set('priority',s.priority==='first'?'集火重甲':'集火前排')
 set('skill','脈衝'+(s.skillReady>s.tick?Math.ceil((s.skillReady-s.tick)/20):''))
 set('power','調電'+(s.powerReady>s.tick?Math.ceil((s.powerReady-s.tick)/20):''))
 if(s.power)set("power",(s.power==="lower"?"下":"上")+"⚡"+(s.powerReady>s.tick?Math.ceil((s.powerReady-s.tick)/20):"調電"))
 const w=t?.type??type
 const damage=({gun:11,slow:6,blast:16} as any)[w],level=t?.level||1
 const damageAt=(l:number)=>+(damage*(1+.75*(l-1))).toFixed(2)
 set('spec',names[w]+' · 射程 '+({gun:180,slow:165,blast:145} as any)[w]+' · 傷害 '+damageAt(level)+(t&&level<3?' → '+damageAt(level+1):''))
 set('reason',p?s.reason+' 倒數結束前可改路。':s.manual&&pending?'逾時下路放行最多 '+Math.min(2,s.remaining)+' 隻。':'')
 const k=[type,t?.slot,t?.level].join()
 if(k!==key){
 key=k
 $('weapons').innerHTML=t?'<button id="upgrade" class="active">'+(t.level===3?'已滿級':'升級 ⬡ '+60*t.level)+'</button><button id="back">返回建造</button>':Object.keys(names).map((v,i)=>'<button id="'+v+'" class="'+(type===v?'active':'')+'"><svg width="48" height="42" viewBox="0 0 48 42" fill="#7195a4" stroke="#a9dcd9" stroke-width="2"><path d="M5 36L10 26H34L39 36Z M12 25V15L19 10H28L33 15V25Z"/><path fill="#57ecd4" d="'+['M24 12L42 2L45 7L29 18Z','M16 16V4H20V16ZM25 16V4H29V16Z','M19 13L31 1L42 10L29 22Z'][i]+'"/></svg>'+names[v]+'<em>⬡ '+[60,70,90][i]+'</em></button>').join('')
 if(t){$('upgrade').onclick=()=>send('upgrade',{slot:selected});$('back').onclick=()=>{selected=null;draw()}}
 else for(const v in names)$(v).onclick=()=>{type=v;draw()}
 }
 if(t)$('upgrade').disabled=!live||t.level>=3||s.money<60*t.level
 const event=s.roomId+s.seq
 if(previous!==event){
 previous=event
 const list=s.events.map((e:any)=>{const row=document.createElement('div'),b=document.createElement('b');b.textContent=e.kind;b.className=e.kind==='拒絕'?'bad':e.kind==='已執行'?'done':'';row.append(b,e.text);return row})
 if(!list.length)list.push('你管建造，我控閘。下路短，先在亮點部署火力。')
 $('log').replaceChildren(...list)
 if(voice){speechSynthesis.cancel();const e=s.events.find((x:any)=>x.tick>=s.tick-2&&x.text.includes('告急'))||s.events.find((x:any)=>x.tick>=s.tick-2&&!x.text.startsWith('你｜')&&/告急|計畫|通訊/.test(x.kind+x.text));if(e){const a=new SpeechSynthesisUtterance(e.text);a.lang='zh-TW';speechSynthesis.speak(a)}}
 }
}
for(const id of ['start','replay'])$(id).onclick=()=>{selected=preview=null;type='gun';send(id,id==='start'?{guided:true,ridge:$('sector').value==='ridge'}:{})}
$('skip').onclick=()=>send('skip');$('retry').onclick=()=>{selected=preview=null;type='gun';send('retry')}
$('take').onclick=()=>send(s.manual?'auto':'takeover')
$('lane').onchange=draw
$('size').oninput=draw
$('power').onclick=()=>send('route_power',{lane:$('lane').value})
$('skill').onclick=()=>send('cast_skill',{lane:$('lane').value})
$('priority').onclick=()=>send('set_priority',{priority:s.priority==='first'?'strong':'first'})
$('release').onclick=()=>send('plan_release',{lane:$('lane').value,batchSize:+$('size').value,waveId:s.wave,executeAtTick:Math.min(s.deadlineTick,s.tick+30)})
for(const b of $('quick').children)b.onclick=()=>send('say',{text:b.textContent})
document.querySelector('form')!.onsubmit=e=>{e.preventDefault();send('say',{text:$('msg').value});$('msg').value=''}
$('voice').onclick=()=>{if(!window.speechSynthesis)return set('voice','無語音');voice=!voice;speechSynthesis.cancel();set('voice',voice?'語音 開':'語音 關')}
const record=new URLSearchParams(location.search).has('playtest')?recorder():null
let speed:number
function connect(){
 ws=new WebSocket('ws://'+location.host+'/play')
 ws.onopen=()=>ws.send(JSON.stringify({resume:sessionStorage.seat}))
 ws.onmessage=e=>{const v=JSON.parse(e.data);if(v.key){sessionStorage.seat=v.key;speed=v.speed;set('net','● 已連線');return}s=v;record?.(v,speed);draw()}
 ws.onclose=e=>{
  window.speechSynthesis?.cancel()
  if(e.code===4001){
   // Another tab owns this match. A reconnect here would evict it again.
   sessionStorage.removeItem('seat')
   record?.(null,speed)
   s=null
   set('net','已移交')
   document.querySelector('section')!.hidden=true
   $('transferred').hidden=false
   $('fresh').onclick=()=>location.reload()
   $('fresh').focus()
   return
  }
  set('net','重連中')
  setTimeout(connect,600)
 }
}
connect()
