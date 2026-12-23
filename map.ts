import {vehicle,emplacement,impact} from './combat'
import {healthBars} from './health'
import Phaser from 'phaser'
import {pads,position,routes as original,ridge} from './geometry'

const cyan='#58ffda', ice='#93deff', amber='#ffba49', red='#ff645c', ink='#061420'
const W=1000,H=640
type C=CanvasRenderingContext2D

// A deterministic height field lit from the north west. Keep the valley floor below the road deck.
function relief(c:C){
  let seed=820
  const rnd=()=>((seed=Math.imul(1664525,seed)+1013904223|0)>>>0)/4294967296
  const grid=Float32Array.from({length:65536},rnd)
  function noise(x:number,y:number){
    const a=Math.floor(x),b=Math.floor(y),i=(a+256*b)&65535
    x-=a;y-=b
    return (grid[i]*(1-x)+grid[(i+1)&65535]*x)*(1-y)+(grid[(i+256)&65535]*(1-x)+grid[(i+257)&65535]*x)*y
  }
  const field=new Float32Array(W*H),im=c.createImageData(W,H)
  const clamp=(t:number)=>Math.min(1,Math.max(t,0))
  for(let y=0,i=0;y<H;y++)for(let x=0;x<W;x++,i++){
    let a=(x+y*.49)/105+noise(x/80,y/70)*.38,b=(y-x*.38)/148
    let h=0,w=1
    for(let j=0;j<7;j++){
      const p=1-Math.abs(noise(a,b)*2-1)
      h+=w*p*p
      w*=.49*(.32+.78*p)
      const old=a;a=(a+b)*1.45;b=(b-old)*1.45
    }
    const rim=Math.max(Math.abs(x-500)/500,Math.abs(y-320)/320)
    field[i]=h*(.46+rim*.44)+rim*.42
  }
  for(let i=0;i<field.length;i++){
    const h=field[i],v=(h-(field[i-1]||h))*.55+(h-(field[i-W]||h))*.8
    const light=clamp(v*5+.46), snow=clamp((h-.87+light*.36)*3.6)
    const shade=clamp((h-field[Math.max(0,i-9006)])*.95+.81)
    const l=(.18+.97*light)*(.24+.76*clamp(h))*(.62+.45*shade)+rnd()*.07
    im.data.set([6+l*(36+148*snow),17+l*(69+140*snow),26+l*(88+138*snow),255],i*4)
  }
  c.putImageData(im,0,0)
  const vignette=c.createRadialGradient(500,340,60,500,340,590)
  vignette.addColorStop(0,'#04182744');vignette.addColorStop(.73,'#04182722');vignette.addColorStop(1,'#00101ab8')
  c.fillStyle=vignette;c.fillRect(0,0,W,H)
  for(let x=0;x<W;x+=50)for(let y=20;y<H;y+=50){
    c.fillStyle='#c7faff10';c.fillRect(x,y,50,1);c.fillRect(x,y,1,50)
    c.fillStyle='#c7faff66';c.fillRect(x-3,y,7,1);c.fillRect(x,y-3,1,7)
  }
}
function pen(c:C){
  function path(p:number[][],color:string,size:number,dash:number[]=[],offset=0){
    c.beginPath();p.forEach(([x,y])=>c.lineTo(x,y))
    c.strokeStyle=color;c.lineWidth=size;c.setLineDash(dash);c.lineDashOffset=offset;c.stroke();c.setLineDash([])
  }
  function poly(x:number,y:number,r:number,n:number,color:string,stroke='',a=Math.PI/n){
    c.beginPath()
    for(let i=0;i<n;i++)c.lineTo(x+r*Math.cos(i*2*Math.PI/n+a),y+r*Math.sin(i*2*Math.PI/n+a))
    c.closePath();c.fillStyle=color;c.fill()
    if(stroke){c.strokeStyle=stroke;c.lineWidth=2;c.stroke()}
  }
  function box(x:number,y:number,w:number,h:number,color:string){
    c.fillStyle=color;c.fillRect(x-w/2,y-h/2,w,h)
  }
  function label(x:number,y:number,text:string,color:string,size=22){
    c.font='bold '+size+'px "Microsoft JhengHei",sans-serif';c.textAlign='center';c.textBaseline='middle'
    c.fillStyle=color;c.fillText(text,x,y)
  }
  return {path,poly,box,label}
}
function terrain(mobile=false, glacier?:HTMLImageElement,second=false){
  const routes=second?ridge:original
  const surface=document.createElement('canvas');surface.width=W;surface.height=H
  const c=surface.getContext('2d')!
  if(glacier){
    c.drawImage(glacier,0,0,W,H)
    const shade=c.createRadialGradient(500,320,140,500,320,590)
    shade.addColorStop(0,'#00162920')
    shade.addColorStop(1,'#000c2070')
    c.fillStyle=shade
    c.fillRect(0,0,W,H)
  }else relief(c)
  const {path,box,label,poly}=pen(c)
  c.lineJoin='round'
  for(const road of [[[0,330],[198,330]],routes.upper,routes.lower]){
    c.save();c.translate(8,16);c.shadowColor='#000b14';c.shadowBlur=13;path(road,'#0009189a',59);c.restore()
    for(let i=1;i<road.length;i++){
      const [x,y]=road[i-1],dx=road[i][0]-x,dy=road[i][1]-y
      const count=Math.ceil(Math.hypot(dx,dy)/120)
      for(let j=0;j<count;j++){
        const f=(j+.5)/count
        c.save();c.translate(x+dx*f,y+dy*f);c.rotate(Math.atan2(dy,dx))
        for(const side of [-1,1]){
          box(0,side*27,22,16,ink);box(0,side*28,17,10,'#65869a')
          box(0,side*30,13,5,'#172635');box(0,side*30,6,3,'#b6e4ff')
        }
        c.restore()
      }
    }
    path(road,'#091420',56)
    path(road,'#5b7989',51)
    path(road,'#35586b',50,[21,3])
    path(road,'#bbdce9',49,[6,103])
    path(road,'#091722',43)
    path(road,'#253e50',37)
    path(road,'#122939',36,[2,22])
    path(road,'#0a1b27',27)
    path(road,'#293e4b',2,[9,10])
  }
  // Service hangars, loading stripes, vents and raised cable runs
  function hangar(x:number,y:number,a:number){
    c.save();c.translate(x,y);c.rotate(a)
    box(5,10,97,56,'#06131fd4')
    box(0,0,94,50,'#14232d')
    box(0,-6,88,34,'#6c8595')
    box(0,-15,88,13,'#adbfc8')
    for(let u=-42;u<=42;u+=14){
      box(u,-6,3,35,'#385064');box(u+2,-13,1,18,'#e0f6ff')
      box(u,17,7,3,u>12?'#ffc981':'#415663')
    }
    box(-15,-6,36,21,ink)
    for(let u=-28;u<0;u+=5)box(u,-6,2,16,'#657886')
    box(19,-6,21,19,'#385064')
    poly(19,-6,9,10,ink,'#8aa9ba')
    for(let j=0;j<6;j++)poly(19+5*Math.cos(j*1.047),-6+5*Math.sin(j*1.047),2,4,'#9caebb')
    box(42,-19,8,8,ink);box(42,-19,4,4,'#ffac47')
    c.restore()
  }
  for(let x of [888,901]){
    path([[x,279],[x,192],[975+(x-888),117],[975+(x-888),-2]],ink,10)
    path([[x,279],[x,192],[975+(x-888),117],[975+(x-888),-2]],'#798e98',5)
  }
  hangar(909,188,-Math.PI/4)
  hangar(974,246,0)
  hangar(68,557,Math.PI/4)
  hangar(23,598,Math.PI/4)
  hangar(42,494,Math.PI/4)
  for(const [x,y] of [[196,70],[819,509]]){
    const w=mobile?116:103,h=mobile?52:43
    box(x,y,w,h,ink);box(x-w/2,y,4,h,ice)
    label(x,y+1,y===70?'上路':'下路','#e8f8ff',mobile?36:29)
  }
  for(let x=12;x<166;x+=33) path([[x-5,320],[x+5,330],[x-5,340]],red,5)
  // Relay compound and conduit
  path([[850,330],[1000,330]],ink,70)
  for(let y of [308,352]){
    box(935,y,150,10,'#637c91');box(935,y,150,3,cyan)
  }
  for(const x of [855,941])for(const y of [294,365]){
    box(x,y+5,46,55,ink);box(x,y,40,48,'#597589');box(x,y-3,36,40,'#b3cbd5')
    for(let i=-12;i<=12;i+=6)box(x,y+i,26,4,'#203647')
  }
  for(const [r,color] of [[67,ink],[61,'#7392aa'],[54,'#274658'],[49,'#0a2233'],[42,'#174352']] as const)poly(897,330,r,8,color)
  poly(897,330,39,8,'#164354',cyan)
  label(897,331,'核心',cyan,mobile?33:29)
  return surface
}
function render(c:C,bg:HTMLCanvasElement,s:any,sel:any,ms:number){
  const routes=s.ridge?ridge:original
  const reduced=s.reduced
  if(reduced)ms=0
  c.drawImage(bg,0,0)
  const {path,box,label,poly}=pen(c)
  const pulse=.5+.5*Math.sin(ms/240)
  const enemies=(s.enemies||[]).filter((e:any)=>e.p>=0).map((e:any)=>({...e,...position(e.lane,e.p,s.ridge)}))
  c.lineJoin='round'
  const last=s.last
  const next=s.phase==='ready'?'lower':s.plan?.lane
  c.save()
  c.beginPath();c.rect(0,0,834,H);c.clip()
  for(const lane of ['upper','lower'] as const){
    const released=enemies.some((e:any)=>e.lane===lane)||last?.lane===lane&&s.tick-last.tick<70
    if(released){
      c.shadowColor=amber;c.shadowBlur=12
      path(routes[lane],amber,6)
      c.shadowBlur=0
      path(routes[lane],'#fff3ca',4,[9,66],-ms/7)
    }
    if(next===lane){
      const route=routes[lane]
      c.save();if(released)c.translate(lane==='upper'?9:-9,9)
      path(route,amber,6,[17,13],-ms/30)
      c.restore()
    }
    if(s.power===lane)path(routes[lane],cyan,3,[5,26],ms/13)
  }
  c.restore()
  const active=last?.lane??next
  poly(198,335,47,8,ink)
  poly(198,330,42,8,'#364754',amber)
  poly(198,330,34,8,ink)
  c.save();c.translate(198,330);c.rotate(active==='lower'?Math.PI/4:active==='upper'?-Math.PI/2:0)
  for(let x of [-9,7])path([[x-6,-15],[x+7,0],[x-6,15]],amber,7)
  c.restore()
  for(const e of enemies){
    const {x,y}=e
    const ahead=position(e.lane,Math.min(1,e.p+.002),s.ridge)
    vehicle(c,e,Math.atan2(ahead.y-y,ahead.x-x),reduced?0:s.tick)
  }
  // Draw all splash and beam effects below every build position.
  for(const t of s.towers??[]){
    const {x,y}=pads[t.slot]
    const color=t.type==='slow'?ice:t.type==='blast'?'#cea7ff':cyan
    const target=t.hit
    const age=s.tick-t.shot
    if(target&&age<10){
      if(age<3){
        path([[x,y],[target.x,target.y]],color,5)
        path([[x,y],[target.x,target.y]],'#ffffff',2)
      }
      impact(c,t,age,color,reduced)
    }
  }
  pads.forEach(({x,y},i)=>{
    const t=s.towers?.find((t:any)=>t.slot===i)
    const hint=!i&&s.guided&&!s.manual&&!s.last&&!s.towers?.length
    const color=t?.type==='slow'?ice:t?.type==='blast'?'#cea7ff':cyan
    if(sel===i)poly(x,y,(t?.type??s.weapon)==='slow'?165:(t?.type??s.weapon)==='blast'?145:180,80,'#40ffd522',cyan)
    if(hint||sel===i)poly(x,y,41+pulse*10,8,'#3affce44',hint?'#ffef9a':cyan)
    poly(x+3,y+6,38,8,ink)
    poly(x,y,35,8,'#254350',hint?'#ffe985':color)
    poly(x,y,29,8,ink)
    if(!t){
      const bright=hint?'#ffea89':color
      c.shadowColor=bright;c.shadowBlur=10;box(x,y,29,6,bright);box(x,y,6,29,bright);c.shadowBlur=0
      return
    }
    const age=s.tick-t.shot
    const aim=enemies.find((e:any)=>e.id===t.target)??t.hit
    c.save();c.translate(x,y)
    emplacement(c,t,color,reduced?10:age,aim?Math.atan2(aim.y-y,aim.x-x):i<3?1:-1)
    c.restore()
    for(let j=0;j<t.level;j++)box(x+(j-(t.level-1)/2)*12,y+32,9,6,color)
  })
  if(!reduced&&s.coreHit!=null&&s.tick-s.coreHit<12){
    c.save()
    c.globalAlpha=(12-s.tick+s.coreHit)/12
    const flare=c.createRadialGradient(900,330,16,900,330,135)
    flare.addColorStop(0,'#ff644e99');flare.addColorStop(1,'#ff644e00')
    c.fillStyle=flare;c.fillRect(765,195,235,270)
    c.restore()
  }
  if(!reduced)for(let i=1;i<=95;i++){
    c.fillStyle='#e4ffff66'
    c.fillRect((i*173.8+ms/32)%W,(i*79+ms/(22+i%25))%H,1+i%3,2)
  }
  // Paint after snow and core damage so alerts cannot wash out the health indicators.
  for(const {enemy:e,x,barY,labelY,w} of healthBars(enemies)){
    box(x,barY,w,6,ink)
    c.fillStyle=e.boss?amber:red
    c.fillRect(x-w/2+1,barY-2,(w-2)*e.hp/e.max,4)
    if(e.boss){
      box(x,labelY,w,19,ink)
      label(x,labelY,'破冰重甲',amber,16)
    }
  }
}

export function mount(el:HTMLElement,onPad:(id:number)=>void){
  let second=false,hover=-1
  let bg:HTMLCanvasElement
  const maps=[new Image(),new Image()]
  function loadSector(){
    const image=maps[Number(second)]
    if(!image.src){
      image.onload=()=>{if(image===maps[Number(second)])loadSector()}
      image.src=second?'/ridge.webp':'/glacier.webp'
    }
    if(image.complete&&image.naturalWidth)bg=terrain(el.clientWidth<600,image,second)
    else bg=terrain(el.clientWidth<600,undefined,second)
  }
  loadSector()
  let state:any={phase:'ready',wave:1,tick:0},selected:any=null
  function nearest(p:Phaser.Input.Pointer){
    return pads.findIndex(({x,y})=>Math.hypot(p.x-x,p.y-y)<58)
  }
  class Station extends Phaser.Scene {
    create(){
      this.input.on('pointerdown',(p:Phaser.Input.Pointer)=>{
        const id=nearest(p)
        if(id>=0)onPad(id)
      })
      this.input.on('pointermove',(p:Phaser.Input.Pointer)=>{
        hover=nearest(p)
        this.game.canvas.style.cursor=nearest(p)>=0?'pointer':'default'
      })
      this.input.on('gameout',()=>{hover=-1})
      this.game.events.on(Phaser.Core.Events.POST_RENDER,()=>{
        render(this.game.canvas.getContext('2d')!,bg,state,selected??state.preview??(hover>=0?hover:null),performance.now())
      })
    }
  }
  const game=new Phaser.Game({type:Phaser.CANVAS,width:W,height:H,parent:el,scene:Station,
    banner:false,audio:{noAudio:true},scale:{mode:Phaser.Scale.FIT,autoCenter:Phaser.Scale.CENTER_BOTH}})
  game.canvas?.setAttribute('aria-label','極地中繼站，點選加號建造防禦塔')
  return (s:any,sel:any)=>{
    if(!!s.ridge!==second){
      second=!!s.ridge
      game.canvas?.setAttribute('aria-label',(second?'暮光裂谷':'極地中繼站')+'，點選加號建造防禦塔')
      loadSector()
    }
    state=s;selected=sel
  }
}
