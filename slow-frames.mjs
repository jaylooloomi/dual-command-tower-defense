// Runs inside the page (page.addInitScript(slowFrames, 5000)), before the game's own scripts.
// Without a GPU, drawing takes all the CPU and the game server starves, so CI draws a frame every `gap` ms,
// unless drawFrames(n) in e2e.mjs asks for n frames at full speed.
export function slowFrames(gap){
 const native=window.requestAnimationFrame.bind(window),nativeCancel=window.cancelAnimationFrame.bind(window)
 window.fastFrames=0
 window.framesRun=0
 // Only callbacks that draw with WebGL count as frames: the playtest log also runs on requestAnimationFrame.
 let drawCalls=0
 for(const name of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced']){
  const original=WebGL2RenderingContext.prototype[name]
  WebGL2RenderingContext.prototype[name]=function(...args){drawCalls++;return original.apply(this,args)}
 }
 let lastId=0
 const pending=new Map()
 window.requestAnimationFrame=fn=>{
  const id=++lastId
  const run=time=>{
   pending.delete(id)
   const before=drawCalls
   fn(time)
   if(drawCalls===before)return
   window.framesRun++
   if(window.fastFrames>0)window.fastFrames--
  }
  const start=()=>pending.set(id,{frame:native(run)})
  if(window.fastFrames>0)start()
  else pending.set(id,{timer:setTimeout(start,gap)})
  return id
 }
 // Without this, a scene removed by a map change would keep drawing in the background.
 window.cancelAnimationFrame=id=>{
  const waiting=pending.get(id)
  if(!waiting)return
  pending.delete(id)
  if(waiting.timer!==undefined)clearTimeout(waiting.timer)
  else nativeCancel(waiting.frame)
 }
}
