import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {WebSocketServer} from 'ws'
import {advanceSession} from './session.ts'
import {Room} from './room.ts'
const ai=process.env.GAME_AGENT==='Codex'&&!process.env.RULES_ONLY ? await import('./router.ts') : null
import {randomUUID} from 'node:crypto'
const speed=Number(process.env.TEST_SPEED||1)
const port=Number(process.env.PORT||5186),host='127.0.0.1:'+port

const wss=new WebSocketServer({noServer:true,maxPayload:2048})
const rooms=new Map()
function create(){
 const room=new Room(ai?600:undefined),router=ai?new ai.Router(room,undefined,ai.adapters.Codex!):undefined
 return {room,router,queue:[] as any[],until:Date.now()+60000,ws:null as any}
}
const http=createServer((req,res)=>{
 if(req.headers.host!==host){res.writeHead(403);return res.end()}
 const path=req.url?.split('?')[0]||'/'
 if(!['/','/review.html','/glacier.webp','/ridge.webp','/combat.wav'].includes(path)&&!/^\/assets\/[\w-]+\.(js|css)$/.test(path)){res.writeHead(404);return res.end()}
 res.setHeader('Content-Type',path==='/'||path==='/review.html'?'text/html;charset=utf-8':path.endsWith('.webp')?'image/webp':path.endsWith('.wav')?'audio/wav':path.endsWith('.js')?'text/javascript':'text/css')
 readFile(path==='/'?'dist/index.html':'dist'+path).then(b=>res.end(b)).catch(()=>{res.writeHead(404);res.end()})
})
http.on('upgrade',(req,socket,head)=>{
 if(req.headers.host!==host||req.headers.origin!=='http://'+host||req.url!='/play')return socket.destroy()
 wss.handleUpgrade(req,socket,head,ws=>{
 let session:any
 const timer=setTimeout(()=>{if(!session)ws.close()},3000)
 function detach(){
   clearTimeout(timer)
   if(session?.ws===ws){
     session.ws=null
     session.queue.length=0
     session.router?.suspend()
   }
 }
 ws.on('error',()=>{detach();ws.terminate()})
 ws.on('close',detach)
 ws.on('message',data=>{
 try{
 const msg=JSON.parse(data.toString())
 if(!session){
 clearTimeout(timer)
 let key=msg.resume
 if(!rooms.has(key)){if(rooms.size>=16)return ws.close();key=randomUUID();rooms.set(key,create())}
 session=rooms.get(key)
 const previous=session.ws
 session.ws=ws
 previous?.close(4001,'Seat transferred')
 ws.send(JSON.stringify({key,speed}));return
 }
 if(session.ws===ws&&session.queue.length<10&&msg?.type)session.queue.push(msg)
 }catch{ws.close()}
 })
 })
})
setInterval(()=>{
 for(const [key,r] of rooms){
 if(!advanceSession(r,Date.now()))rooms.delete(key)
 }
},50/speed)
http.listen(port,'127.0.0.1',()=>console.log('http://'+host))
