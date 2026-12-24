export const pads=[ [350,388],[492,550],[645,390],[130,169],[328,212],[476,70],[624,239],[810,117] ].map(([x,y])=>({x,y}))
export const routes={
 upper:[[198,330],[198,176],[270,104],[372,104],[460,192],[528,192],[602,118],[695,118],[777,200],[777,257],[850,330]],
 lower:[[198,330],[326,458],[692,458],[820,330],[850,330]]
}
// Second map (暮光裂谷). Same start, end and pads as the first map.
export const ridge={
 upper:[[198,330],[198,230],[265,163],[390,163],[466,239],[532,239],[646,125],[702,125],[850,273],[850,330]],
 lower:[[198,330],[265,397],[265,473],[355,523],[420,458],[560,458],[622,520],[715,470],[715,395],[780,330],[850,330]]
}
// Point at fraction p (0..1 of total length) along any polyline route.
export function along(r:number[][],p:number){
 const lengths=r.slice(1).map(([x,y],i)=>Math.hypot(x-r[i][0],y-r[i][1]))
 let d=p*lengths.reduce((a,b)=>a+b)
 for(let i=0;i<lengths.length;i++){
   if(d<=lengths[i]){
     const [x,y]=r[i], f=d/lengths[i]
     return {x:x+(r[i+1][0]-x)*f,y:y+(r[i+1][1]-y)*f}
   }
   d-=lengths[i]
 }
 // Float error can run past the last segment; the route's own end point is the answer.
 return {x:r[r.length-1][0],y:r[r.length-1][1]}
}
export function position(lane:keyof typeof routes,p:number,second=false){
 return along((second?ridge:routes)[lane],p)
}
