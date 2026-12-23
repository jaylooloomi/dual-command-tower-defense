type C=CanvasRenderingContext2D
function steel(c:C,h:number){
 const g=c.createLinearGradient(0,-h,0,h)
 for(const [at,color] of [[0,'#f4fcff'],[.18,'#9bb9cc'],[.48,'#53758a'],[.54,'#293d54'],[1,'#101e30']] as const)g.addColorStop(at,color)
 return g
}
function plate(c:C,x:number,y:number,w:number,h:number,color:string|CanvasGradient){
 c.fillStyle=color;c.strokeStyle='#030e1b';c.lineWidth=1.5
 c.beginPath();c.roundRect(x,y,w,h,Math.min(3,h/3));c.fill();c.stroke()
}
function light(c:C,x:number,y:number,r:number,color:string){
 const g=c.createRadialGradient(x,y,0,x,y,r)
 g.addColorStop(0,'#ffffff');g.addColorStop(.16,color);g.addColorStop(1,color+'00')
 c.fillStyle=g;c.fillRect(x-r,y-r,r*2,r*2)
}
export function vehicle(c:C,e:any,angle:number,tick:number){
 const boss=e.boss,heavy=e.heavy||boss
 const size=boss?1.65:heavy?1.05:.84
 const accent=e.slow>tick?'#69ebff':boss?'#ffb13b':'#ff5038'
 c.save();c.translate(e.x,e.y);c.rotate(angle);c.scale(size,size)
 const metal=steel(c,18)
 c.fillStyle='#020916ba';c.beginPath();c.ellipse(-2,3,23,17,0,0,Math.PI*2);c.fill()
 if(heavy){
  for(const side of [-1,1]){
   plate(c,-19,side*12-5,37,10,metal)
   for(let i=0;i<7;i++)plate(c,-18+i*5+tick%4,side*12-4,2,8,'#364151')
  }
  plate(c,-17,-10,34,20,'#983e32')
  plate(c,-10,-9,21,18,metal)
  for(const y of boss?[-5,5]:[0])plate(c,2,y-2,22,5,'#c0cdd3')
  if(boss)for(const d of [-1,1])plate(c,15,d*12-4,11,8,'#ffb13b')
 }else{
  for(const d of [-1,1]){
   c.beginPath();c.moveTo(17,0);c.lineTo(-19,22*d);c.lineTo(-10,3*d);c.closePath()
   c.fillStyle=metal;c.fill();c.strokeStyle='#271722';c.lineWidth=2;c.stroke()
   plate(c,-13,10*d-3,18,6,'#ff5335')
   light(c,-15,10*d,7,accent)
  }
  plate(c,-13,-7,30,14,'#782432')
 }
 plate(c,-8,-5,11,10,'#180e18');light(c,-2,0,10,accent)
 if(e.slow>tick){c.strokeStyle=accent;c.lineWidth=2;c.beginPath();c.arc(0,0,21,0,Math.PI*2);c.stroke()}
 c.restore()
}
export function turret(c:C,t:any,color:string,age:number){
 const metal=steel(c,22)
 const recoil=Math.max(0,1-age/5)
 plate(c,-23,-20,40,40,metal)
 for(const d of [-1,1]){
  plate(c,-19,d*17-4,30,8,'#243948')
  for(let j=0;j<t.level;j++)plate(c,-16+9*j,d*17-3,6,6,color)
 }
 if(t.type==='slow'){
  c.rotate(age*.03)
  for(let i=0;i<6;i++){
   c.rotate(Math.PI/3)
   plate(c,9,-5,18,10,metal);plate(c,21,-4,5,8,color)
  }
  light(c,0,0,17+recoil*12,color)
 }else{
  const blast=t.type==='blast',h=blast?16:7
  for(const y of blast?[0]:t.level===3?[-10,0,10]:[-6,6]){
   c.save();c.translate(0,y)
   const end=(blast?35:41)-recoil*8
   plate(c,0,-h/2,end,h,steel(c,h/2))
   plate(c,end-10,-h*.65,12,h*1.3,steel(c,h*.65))
   plate(c,end-6,-h*.6,4,h*1.2,color)
   if(recoil)light(c,end+3,0,22*recoil,'#ffbf52')
   c.restore()
  }
  plate(c,-21,-14,26,28,metal);plate(c,-17,-10,14,20,'#122b39')
  for(let i=-6;i<=6;i+=6)plate(c,-15,i-2,10,4,color)
 }
}
export function impact(c:C,t:any,age:number,color:string,reduced:boolean){
 const {x,y}=t.hit
 const blast=t.type==='blast',ice=t.type==='slow'
 const f=age/10,r=8+(blast?82:ice?34:18)*Math.sqrt(f)
 c.save()
 c.globalAlpha=1-f
 light(c,x,y,reduced?14:r,blast?'#ff7824':color)
 if(!reduced){
  c.strokeStyle=color;c.lineWidth=3*(1-f)
  c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.stroke()
  for(let i=0;i<(blast?20:9);i++){
   const a=i*2.4+t.shot,d=r*(.6+i%5*.15)
   c.save();c.translate(x+Math.cos(a)*d,y+Math.sin(a)*d+12*f*f);c.rotate(a)
   c.fillStyle=ice?'#abfaff':i%2?'#ffb649':'#fff9e3'
   c.fillRect(0,0,ice?10:6,ice?4:2);c.restore()
  }
 }
 c.restore()
}

// Cache idle rotations in 8 x 4 sheets. Recoil and the rotating cryo coil stay live.
const sheets=new Map<string,HTMLCanvasElement>()
export function emplacement(c:C,t:any,color:string,age:number,angle:number){
 if(age<5||t.type==='slow'){
  c.rotate(angle)
  turret(c,t,color,age)
  return
 }
 const key=t.type+t.level
 const size=96
 let sheet=sheets.get(key)
 if(!sheet){
  sheet=document.createElement('canvas')
  sheet.width=size*8;sheet.height=size*4
  const pen=sheet.getContext('2d')!
  for(let i=0;i<32;i++){
   pen.save()
   pen.translate((i%8+.5)*size,(Math.floor(i/8)+.5)*size)
   pen.rotate(i*Math.PI/16)
   turret(pen,t,color,10)
   pen.restore()
  }
  sheets.set(key,sheet)
 }
 const frame=(Math.round(angle*16/Math.PI)+32)%32
 c.drawImage(sheet,frame%8*size,Math.floor(frame/8)*size,size,size,-size/2,-size/2,size,size)
}
