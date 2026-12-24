import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {WebSocketServer} from 'ws'
import {advanceSession,claimSeat,resumeSeat,takeSeat} from './session.ts'
import {Room} from './room.ts'
const ai=process.env.GAME_AGENT==='Codex'&&!process.env.RULES_ONLY ? await import('./router.ts') : null
import {randomUUID} from 'node:crypto'
const speed=Number(process.env.TEST_SPEED||1)
const port=Number(process.env.PORT||5186)
const allowedHosts=new Set(['127.0.0.1:'+port,'localhost:'+port])
const allowedOrigins=new Set(['http://127.0.0.1:'+port,'http://localhost:'+port])

const mimeTypes:Record<string,string>={
 js:'text/javascript;charset=utf-8',
 css:'text/css;charset=utf-8',
 svg:'image/svg+xml',
 png:'image/png',
 webp:'image/webp',
 woff2:'font/woff2',
 json:'application/json;charset=utf-8'
}

const wss=new WebSocketServer({noServer:true,maxPayload:2048})
const rooms=new Map()
function create(){
 const room=new Room(ai?600:undefined),router=ai?new ai.Router(room,undefined,ai.adapters.Codex!):undefined
 return {room,router,queue:[] as any[],until:Date.now()+60000,ws:null as any,generation:0}
}
const http=createServer((req,res)=>{
 if(!req.headers.host||!allowedHosts.has(req.headers.host)){res.writeHead(403);return res.end()}
 const path=req.url?.split('?')[0]||'/'
 if(path==='/favicon.ico'){res.writeHead(204);return res.end()}
 if(path!=='/'&&!/^\/assets\/[\w.-]+\.(js|css|svg|png|webp|woff2|json)$/.test(path)){res.writeHead(404);return res.end()}
 const ext=path.split('.').pop()||''
 res.setHeader('Content-Type',path==='/'?'text/html;charset=utf-8':(mimeTypes[ext]||'application/octet-stream'))
 readFile(path==='/'?'dist/index.html':'dist'+path).then(b=>res.end(b)).catch(()=>{res.writeHead(404);res.end()})
})
http.on('upgrade',(req,socket,head)=>{
 if(!req.headers.host||!allowedHosts.has(req.headers.host)||!req.headers.origin||!allowedOrigins.has(req.headers.origin)||req.url!='/play')return socket.destroy()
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
 // A socket the server already closed (e.g. refused with 4001) may still deliver a late frame. Ignore it, so it cannot open a room.
 if(ws.readyState!==ws.OPEN)return
 try{
 const msg=JSON.parse(data.toString())
 if(!session){
 clearTimeout(timer)
 let key=msg.resume
 const existing=rooms.get(key)
 const claim=claimSeat(existing,msg.generation)
 if(claim==='displaced'){clearTimeout(timer);return ws.close(4001,'Seat transferred')}
 if(!existing){if(rooms.size>=16)return ws.close();key=randomUUID();rooms.set(key,create())}
 session=rooms.get(key)
 const previous=claim==='takeover'?takeSeat(session,ws):resumeSeat(session,ws)
 previous?.close(4001,'Seat transferred')
 ws.send(JSON.stringify({key,speed,generation:session.generation}));return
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
http.listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port))
