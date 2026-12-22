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
 if(s?.phase!=='playing')return
 if(s.towers.some((t:any)=>t.slot===id)){selected=selected===id?null:id}
 else{selected=null;send('build',{slot:id,tower:type})}
 draw()
}
const display=mount($('map'),pad)
window.addEventListener('keydown',e=>{if(e.target instanceof HTMLInputElement||e.repeat)return;if(/^[1-8]$/.test(e.key))pad(+e.key-1)})
function draw(){
 display({...s,skip},selected)
 const ready=s.phase==='ready',live=s.phase==='playing',p=s.plan,l=s.last,t=s.towers.find((v:any)=>v.slot===selected)
 skip=!s.guided;const tutorial=live&&!skip&&(s.tick<600||!l);$('retry').hidden=!live||s.wave!==1
 $('start').hidden=!ready;$('replay').hidden=ready||live;$('skip').hidden=!tutorial
 set('wave','0'+s.wave+' / 05');set('money','⬡ '+s.money);set('hp',s.hp+'/20')
 set('hint',ready?'守住核心，撐過五波攻勢。':!live?(s.phase==='won'?'防守成功':'核心失守')+' · 擊破 '+s.kills+' 隻':t?'塔位 '+(selected!+1)+'　'+names[t.type]+' Lv.'+t.level:tutorial?(!s.towers.length?'點亮點或按 1 蓋塔，班長才放行。':!l?'火力就緒，觀察琥珀虛線變實線。':'下一批試「少放」或「走上路」。'):['','點 ＋ 建造，點塔升級','上路較長，可改路爭取時間','喊「少放」分散火力壓力','選路調電強化火力','敵人逼近時用脈衝救場'][s.wave])
 set('status',s.manual?'已接管':s.agentStatus||'規則備援')
 set('plan',ready?'首波預告　下路先行':!live?'作戰結束':p?(s.guided&&!s.towers.length&&!l?'建塔後　':'計畫　')+lane(p.lane)+' × '+p.batchSize+'　／　'+Math.ceil((p.executeAtTick-s.tick)/20)+' 秒':s.manual&&s.remaining?'手動排程　剩 '+Math.ceil((s.deadlineTick-s.tick)/20)+' 秒':'本波已放完 · 清除殘敵')
 set('last',l?'━ 已放行　'+lane(l.lane)+' × '+l.batchSize+'　T+'+l.tick:'等待首次放行')
 set('take',s.manual?'交還班長':'接管閘門')
 $('manual').hidden=!s.manual;$('quick').hidden=s.manual
 set('priority',s.priority==='first'?'集火重甲':'集火前排')
 set('skill','脈衝'+(s.skillReady>s.tick?Math.ceil((s.skillReady-s.tick)/20):''))
 set('power','調電'+(s.powerReady>s.tick?Math.ceil((s.powerReady-s.tick)/20):''))
 if(s.power)set("power",(s.power==="lower"?"下":"上")+"⚡"+(s.powerReady>s.tick?Math.ceil((s.powerReady-s.tick)/20):"調電"))
 const k=[type,t?.slot,t?.level].join()
 if(k!==key){
 key=k
 $('weapons').innerHTML=t?'<button id="upgrade" class="active">'+(t.level===3?'已滿級':'升級 ⬡ '+60*t.level)+'</button><button id="back">返回建造</button>':Object.keys(names).map((v,i)=>'<button id="'+v+'" class="'+(type===v?'active':'')+'"><svg width="48" height="42" viewBox="0 0 48 42" fill="#7195a4" stroke="#a9dcd9" stroke-width="2"><path d="M5 36L10 26H34L39 36Z M12 25V15L19 10H28L33 15V25Z"/><path fill="#57ecd4" d="'+['M24 12L42 2L45 7L29 18Z','M16 16V4H20V16ZM25 16V4H29V16Z','M19 13L31 1L42 10L29 22Z'][i]+'"/></svg>'+names[v]+'<em>⬡ '+[60,70,90][i]+'</em></button>').join('')
 if(t){$('upgrade').onclick=()=>send('upgrade',{slot:selected});$('back').onclick=()=>{selected=null;draw()}}
 else for(const v in names)$(v).onclick=()=>{type=v;draw()}
 }
 const event=s.roomId+s.seq
 if(previous!==event){
 previous=event
 const list=s.events.map((e:any)=>{const row=document.createElement('div'),b=document.createElement('b');b.textContent=e.kind;b.className=e.kind==='拒絕'?'bad':e.kind==='已執行'?'done':'';row.append(b,e.text);return row})
 if(!list.length)list.push('你管建造，我控閘。下路短，先在亮點部署火力。')
 $('log').replaceChildren(...list)
 if(voice){speechSynthesis.cancel();const e=s.events.find((x:any)=>x.tick>=s.tick-2&&x.text.includes('告急'))||s.events.find((x:any)=>x.tick>=s.tick-2&&!x.text.startsWith('你｜')&&/告急|計畫|通訊/.test(x.kind+x.text));if(e){const a=new SpeechSynthesisUtterance(e.text);a.lang='zh-TW';speechSynthesis.speak(a)}}
 }
}
for(const id of ['start','replay'])$(id).onclick=()=>{selected=null;type='gun';send(id,id==='start'?{guided:true}:{})}
$('skip').onclick=()=>send('skip');$('retry').onclick=()=>{selected=null;type='gun';send('retry')}
$('take').onclick=()=>send(s.manual?'auto':'takeover')
$('power').onclick=()=>send('route_power',{lane:$('lane').value})
$('skill').onclick=()=>send('cast_skill',{lane:$('lane').value})
$('priority').onclick=()=>send('set_priority',{priority:s.priority==='first'?'strong':'first'})
$('release').onclick=()=>send('plan_release',{lane:$('lane').value,batchSize:+$('size').value,waveId:s.wave,executeAtTick:Math.min(s.deadlineTick,s.tick+30)})
for(const b of $('quick').children)b.onclick=()=>send('say',{text:b.textContent})
document.querySelector('form')!.onsubmit=e=>{e.preventDefault();send('say',{text:$('msg').value});$('msg').value=''}
$('voice').onclick=()=>{if(!window.speechSynthesis)return set('voice','無語音');voice=!voice;speechSynthesis.cancel();set('voice',voice?'語音 開':'語音 關')}
function connect(){
 ws=new WebSocket('ws://'+location.host+'/play')
 ws.onopen=()=>ws.send(JSON.stringify({resume:sessionStorage.seat}))
 ws.onmessage=e=>{const v=JSON.parse(e.data);if(v.key){sessionStorage.seat=v.key;set('net','● 已連線');return}s=v;draw()}
 ws.onclose=()=>{set('net','重連中');window.speechSynthesis?.cancel();setTimeout(connect,600)}
}
connect()
