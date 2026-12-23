import {pads} from './geometry.ts'

type Unit={x:number,y:number,boss?:boolean,hp:number,max:number}
type Rect={left:number,right:number,top:number,bottom:number}
const padBounds=pads.map(({x,y})=>({left:x-38,right:x+38,top:y-38,bottom:y+38}))
const overlaps=(a:Rect,b:Rect)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top

// Keep the bar centered on its unit. Try the opposite shoulder before moving farther out.
export function healthBars(enemies:Unit[]){
 const occupied=[...padBounds]
 return enemies.map(enemy=>{
  const {x,y,boss}=enemy
  const w=boss?68:34
  const offset=boss?43:25
  for(let gap=offset;gap<640;gap+=10){
   for(const side of [-1,1]){
    const barY=y+gap*side
    const labelY=barY+side*16
    const bounds={
     left:x-w/2-1,right:x+w/2+1,
     top:barY-(boss&&side<0?26:4),
     bottom:barY+(boss&&side>0?26:4)
    }
    if(bounds.top<0||bounds.bottom>640||occupied.some(other=>overlaps(bounds,other)))continue
    occupied.push(bounds)
    return {enemy,x,barY,labelY,w,bounds}
   }
  }
  // In a completely packed column still show every unit's health.
  return {enemy,x,barY:y-offset,labelY:y-offset-16,w,bounds:null}
 })
}
