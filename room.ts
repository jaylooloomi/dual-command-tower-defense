import {z} from 'zod'
import {pads,position} from './geometry.ts'

const laneSchema=z.enum(['lower','upper'])
type Lane=z.infer<typeof laneSchema>
const types=z.enum(['gun','slow','blast'])
type Weapon=z.infer<typeof types>
const slot=z.number().int().min(0).max(pads.length-1)
const n=z.number().int().nonnegative()
const envelope=z.object({roomId:z.string(),commandId:z.string().min(1).max(128),basedOnSeq:n,expiresAtTick:n})
const simple=<T extends string>(type:T)=>envelope.extend({type:z.literal(type)}).strict()
export const commandSchema=z.discriminatedUnion('type',[
 simple('start').extend({ridge:z.boolean().optional(),guided:z.boolean().optional()}),simple('skip'),simple('retry'),simple('replay'),simple('lobby'),simple('takeover'),simple('auto'),
 simple('build').extend({slot,tower:types}),simple('upgrade').extend({slot}),
 simple('say').extend({text:z.string().trim().min(1).max(120)}),
 simple('cast_skill').extend({lane:laneSchema}),simple('route_power').extend({lane:laneSchema}),
 simple('set_priority').extend({priority:z.enum(['first','strong'])}),
 simple('plan_release').extend({lane:laneSchema,waveId:n,batchSize:n.min(1).max(6),executeAtTick:n})
])
const label=(l:Lane)=>l==='lower'?'下路':'上路'
const laneFor=(i:number):Lane=>i<3?'lower':'upper'
type Plan={lane:Lane,batchSize:number,executeAtTick:number,waveId:number}
type Entry={kind:'計畫'|'已執行'|'拒絕'|'通訊',text:string,tick:number,seq:number,event?:string}
type Tower={slot:number,type:Weapon,level:number,target:number,shot:number,hit?:{x:number,y:number}}
type Enemy={heavy?:boolean,boss?:boolean,id:number,lane:Lane,p:number,hp:number,max:number,slow:number}
const armorRank=(e:Enemy)=>e.boss?2:e.heavy?1:0
const weapons={
 gun:{cost:60,range:180,damage:11,delay:10,name:'單體塔'},
 slow:{cost:70,range:165,damage:6,delay:15,name:'減速塔'},
 blast:{cost:90,range:145,damage:16,delay:30,name:'範圍塔'}
}
function initial(ridge=false){
 return {ridge,roomId:crypto.randomUUID(),seq:0,tick:0,revision:0,deadlineTick:0,openedTick:0,
 coreHit:null as number|null,phase:'ready' as 'ready'|'playing'|'lost'|'won',guided:false,wave:1,hp:20,money:180,kills:0,manual:false,
 playerReroutes:0,reason:"",plan:null as Plan|null,remaining:16,towers:[] as Tower[],enemies:[] as Enemy[],
 events:[] as Entry[],power:null as Lane|null,skillReady:0,powerReady:0,
 last:null as {lane:Lane,batchSize:number,tick:number}|null,priority:'first' as 'first'|'strong'}
}
export class Room{
 openingTicks:number
 constructor(openingTicks=100){this.openingTicks=openingTicks}
 s=initial()
 private seen=new Set<string>()
 private serial=0
 private requested?:Lane
 private originalLane?:Lane
 // Back to a fresh briefing on the same map. Used by replay and lobby, so both clear the same state.
 private reset(){
  this.s=initial(this.s.ridge);this.seen.clear();this.serial=this.danger=0;this.small=false;this.requested=this.originalLane=undefined
 }
 private ordersSince=0
 private small=false
 private danger=0
 private emit(kind:Entry['kind'],text:string,event?:string){
  const s=this.s
  s.events.unshift({kind,text,seq:++s.seq,tick:s.tick,event})
  if(s.events.length>50)s.events.pop()
 }
 private open(first=false){
  const s=this.s
  const wait=s.last?180:this.openingTicks
  s.openedTick=s.tick
  s.deadlineTick=s.tick+(s.manual?200:wait)
  this.emit('通訊',first?['我把第一批放下路，幫我在亮點蓋一座塔。','看火力改路。你喊，我切。','重甲來了，說「少放」分批。','調電增傷，脈衝留給漏網的。','最後一波。你補塔，我救場。'][s.wave-1]:'閘門就緒，下一批可改路。',first?'wave.preview':'junction.window')
  s.revision=s.seq
  this.ordersSince=s.revision
  if(!s.manual)this.revise()
 }
 private revise(reason=''){
  const s=this.s
  if(!s.remaining||s.manual)return
  const strength=(l:Lane)=>s.towers.reduce((v,t)=>v+(laneFor(t.slot)===l?t.level:0),0)
  const lane:Lane=this.requested??(s.wave===5&&s.remaining===44?'upper':!s.last?'lower':strength('upper')>strength('lower')?'upper':'lower')
  const cluster=s.towers.some(t=>laneFor(t.slot)===lane&&t.type==='blast')
  const chilled=s.towers.some(t=>laneFor(t.slot)===lane&&t.type==='slow')
  const batchSize=Math.min(s.remaining,this.small?2:cluster?6:chilled?5:4)
  this.plan({lane,batchSize,executeAtTick:s.plan?.executeAtTick??s.deadlineTick,waveId:s.wave},
   reason||(this.requested?'聽你的。':cluster?'範圍塔就緒，合批。':chilled?'減速已就位。':!s.last?'下路先試跑。':'看準火力。'))
 }
 private plan(p:Plan,why:string){
  this.s.reason=why
  this.s.plan=p
  this.emit('計畫',why+Math.ceil((p.executeAtTick-this.s.tick)/20)+' 秒後放'+label(p.lane)+' '+p.batchSize+' 隻。')
 }
 command(role:'human'|'agent',raw:unknown):{ok:boolean,reason?:string}{
  const reject=(reason:string)=>{this.emit('拒絕',reason);return {ok:false,reason}}
  const result=commandSchema.safeParse(raw)
  if(!result.success)return reject('指令格式錯誤')
  const c=result.data,s=this.s
  if(c.roomId!==s.roomId)return reject('房間已更換')
  if(this.seen.has(c.commandId))return reject('重複指令')
  this.seen.add(c.commandId)
  if(c.expiresAtTick<=s.tick)return reject('指令已過期')
  // Several human orders can arrive between two snapshots. Keep them in
  // arrival order only while the same automatic release window is open.
  const ordering=role==='human'&&c.type==='say'&&s.phase==='playing'&&s.plan&&!s.manual
  const earliest=ordering?this.ordersSince:s.revision
  if(c.basedOnSeq<earliest||c.basedOnSeq>s.seq)return reject('局面已更新')
  if(role==='agent'&&(s.manual||!['say','cast_skill','set_priority','route_power','plan_release'].includes(c.type)))return reject('越權或玩家已接管')
  if(role!=='agent'&&role!=='human')return reject('座位無效')
  if(c.type==='retry'&&s.phase==='playing'&&s.wave===1){const ridge=s.ridge;Object.assign(this,new Room(this.openingTicks));this.s.ridge=ridge;this.s.guided=true;this.s.phase='playing';this.open(true);return {ok:true}}
  if(c.type==='lobby'){
   if(role!=='human')return reject('只有玩家能回到開始面板')
   if(!['lost','won'].includes(s.phase))return reject('作戰中不能換地圖')
   this.reset()
   return {ok:true}
  }
  if(c.type==='start'||c.type==='replay'){
   if(c.type==='start'?s.phase!=='ready':!['lost','won'].includes(s.phase))return reject('無法開局')
   if(c.type==='replay')this.reset()
   // Old clients send no ridge flag; that means the first map.
   if(c.type==='start')this.s.ridge=!!c.ridge
   this.s.guided=c.type==='start'&&!!c.guided;this.s.phase='playing';this.open(true);return {ok:true}
  }
  if(s.phase!=='playing')return reject('非作戰階段')
  switch(c.type){
   case 'skip':s.guided=false;break
   case 'takeover':case 'auto':
    if(c.type==='takeover'&&!s.manual)this.originalLane??=s.plan?.lane
    if(c.type==='auto')this.originalLane=undefined
    s.manual=c.type==='takeover';s.plan=null;this.requested=undefined;this.small=false
    if(s.manual)s.guided=false
    else if(s.remaining)this.revise()
    this.emit('已執行',s.manual?'已接管，取消原計畫。逾時下路放 2 隻。':'岔口交還班長。')
    s.revision=s.seq
    this.ordersSince=s.revision
    break
   case 'build':case 'upgrade':{
    const t=s.towers.find(t=>t.slot===c.slot)
    if(c.type==='build'){
     if(t)return reject('塔位已佔用')
     const w=weapons[c.tower]
     if(s.money<w.cost)return reject('資源不足')
     s.money-=w.cost;s.towers.push({slot:c.slot,type:c.tower,level:1,target:-1,shot:-100})
     this.emit('已執行',label(laneFor(c.slot))+w.name+'已就緒。','tower.built')
    }else{
     if(!t||t.level>=3)return reject('無法升級')
     if(s.money<t.level*60)return reject('資源不足')
     s.money-=t.level*60;t.level++
     this.emit('已執行',weapons[t.type].name+'升至 '+t.level+' 級。','tower.built')
    }
    s.revision=s.seq;this.revise();break
   }
   case 'say':
    this.emit('通訊',(role==='human'?'你｜':'班長｜')+c.text,role==='human'?'player.utterance':undefined)
    if(role==='agent')break
    s.revision=s.seq
    if(!s.remaining){this.emit('通訊','已過閘，這批改不了。');break}
    if(s.manual){this.emit('通訊','你在控閘，請直接設定放行。');break}
    if(/上|下|改路|換路/.test(c.text))this.originalLane??=s.plan?.lane
    if(/上/.test(c.text))this.requested='upper'
    else if(/下/.test(c.text))this.requested='lower'
    else if(/改路|換路/.test(c.text))this.requested=s.plan?.lane==='upper'?'lower':'upper'
    if(/少|小|分批/.test(c.text))this.small=true
    else if(/多|大|合批/.test(c.text))this.small=false
    if(/上|下|改路|換路|少|小|分批|多|大|合批/.test(c.text))this.revise('收到。')
    else this.emit('通訊','可喊上路、下路或少放。')
    break
   case 'plan_release':
    if(role==='human'&&!s.manual)return reject('請先接管')
    if(c.waveId!==s.wave||c.batchSize>s.remaining||c.executeAtTick<=s.tick||c.executeAtTick>s.deadlineTick||c.executeAtTick>c.expiresAtTick)return reject('放行窗口或數量無效')
    if(role==='human')this.requested=c.lane
    this.plan({waveId:c.waveId,lane:c.lane,batchSize:c.batchSize,executeAtTick:c.executeAtTick},role==='agent'?'班長確認。':'手動排程。')
    break
   case 'set_priority':s.priority=c.priority;this.emit('已執行',c.priority==='first'?'優先前排。':'優先重甲。');break
   case 'cast_skill':
    if(s.skillReady>s.tick)return reject('脈衝冷卻中')
    if(!s.enemies.some(e=>e.p>=0&&e.lane===c.lane))return reject('沒有目標')
    this.pulse(c.lane);break
   case 'route_power':
    if(s.powerReady>s.tick)return reject('調電冷卻中')
    this.power(c.lane);break
  }
  return {ok:true}
 }
 private pulse(lane:Lane){
  const s=this.s
  for(const e of s.enemies)if(e.lane===lane&&e.p>=0){e.hp-=45;e.slow=s.tick+90}
  s.skillReady=s.tick+600
  this.emit('已執行',label(lane)+'脈衝！冰封減速。')
 }
 private power(lane:Lane){
  this.s.power=lane;this.s.powerReady=this.s.tick+240
  this.emit('已執行',label(lane)+'供電，傷害 +30%。')
 }
 private release(p:Plan){
  const s=this.s,{lane,batchSize}=p
  for(let i=0;i<batchSize;i++){
   const id=++this.serial,heavy=s.wave>=3&&id%4===0,boss=s.wave===5&&s.remaining===i+1
   const max=[34,85,145,215,290][s.wave-1]*(boss?3:heavy?1.5:1)
   if(boss)this.emit('通訊','破冰重甲進入戰區，集中火力！')
   s.enemies.push({id,heavy,boss,lane,p:-i*.052,hp:max,max,slow:0})
  }
  if(this.originalLane&&this.originalLane!==lane&&this.requested===lane&&s.plan===p)s.playerReroutes++
  this.originalLane=undefined
  s.last={lane,batchSize,tick:s.tick};s.remaining-=batchSize
  s.plan=null;this.small=false;this.requested=undefined
  this.emit('已執行',label(lane)+'已放行 '+batchSize+' 隻 · tick '+s.tick)
  s.revision=s.seq
  if(s.remaining)this.open()
  if(!s.manual&&s.wave>=4&&s.power!==lane&&s.tick>=s.powerReady)this.power(lane)
 }
 tick(){
  const s=this.s
  if(s.phase!=='playing')return
  s.tick++
  if(s.guided&&!s.last&&!s.manual&&!s.towers.length&&s.plan){
   if(s.tick%100===0)this.emit('通訊','我等你。點亮點蓋塔，或略過教學。')
   s.openedTick=s.tick
   s.deadlineTick=s.plan.executeAtTick=s.tick+(this.openingTicks)
  }
  if(s.plan&&s.tick>=s.plan.executeAtTick)this.release(s.plan)
  else if(!s.plan&&s.remaining&&s.tick>=s.deadlineTick)this.release({lane:'lower',batchSize:Math.min(2,s.remaining),waveId:s.wave,executeAtTick:s.tick})
  for(const e of s.enemies)e.p+=(e.slow>s.tick?.48:1)/(e.lane==='lower'?275:385)
  const active=s.enemies.filter(e=>e.p>=0).map(e=>({e,...position(e.lane,e.p,s.ridge)}))
  const danger=active.find(a=>a.e.hp>0&&a.e.p>.8)
  if(danger&&s.tick>=this.danger){
   this.danger=s.tick+100
   const lane=danger.e.lane
   this.emit('通訊',label(lane)+'告急！'+(s.manual?'你來救。':'我放早了，先保右邊！'),'lane.at_risk')
   if(!s.manual){
    if(s.tick>=s.skillReady)this.pulse(lane)
    else if(s.tick>=s.powerReady&&s.power!==lane)this.power(lane)
   }
  }
  const distance=(a:{x:number,y:number},b:{x:number,y:number})=>Math.hypot(a.x-b.x,a.y-b.y)
  for(const t of s.towers){
   const w=weapons[t.type]
   if(s.tick-t.shot<w.delay)continue
   const target=active.filter(a=>a.e.hp>0&&distance(a,pads[t.slot])<=w.range)
     .sort((a,b)=>s.priority==='first'?b.e.p-a.e.p:armorRank(b.e)-armorRank(a.e)||b.e.p-a.e.p)[0]
   if(!target)continue
   t.shot=s.tick;t.target=target.e.id;t.hit={x:target.x,y:target.y}
   for(const a of active)if(a===target||t.type==='blast'&&distance(a,target)<90){
    a.e.hp-=w.damage*(1+.75*(t.level-1))*(s.power===a.e.lane?1.3:1)
    if(t.type==='slow')a.e.slow=Math.max(a.e.slow,s.tick+50)
   }
  }
  s.enemies=s.enemies.filter(e=>{
   if(e.hp<=0){s.kills++;s.money+=5;return false}
   if(e.p>=1){s.coreHit=s.tick;s.hp=Math.max(0,s.hp-1);this.emit('已執行',label(e.lane)+'突破，核心 −1。');return false}
   return true
  })
  if(!s.hp){s.phase='lost';s.plan=null;this.emit('通訊','中繼站失守。')}
  else if(!s.remaining&&!s.enemies.length){
   if(s.wave===5){s.phase='won';this.emit('通訊','守住了。好吧，你確實有兩手。')}
   else{s.wave++;s.money+=55;s.remaining=10+s.wave*8;this.open(true)}
  }
 }
}
