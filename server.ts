import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {WebSocketServer} from 'ws'
import {Room} from './room.ts'
const Router=process.env.RULES_ONLY ? class {constructor(room:Room){} update(){} close(){}} : (await import('./router.ts')).Router
import {randomUUID} from 'node:crypto'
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
 const room=new Room(),router=new Router(room)
 return {room,router,queue:[] as any[],until:Date.now()+60000,ws:null as any}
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
 ws.on('error',()=>{ws.terminate()})
 const timer=setTimeout(()=>{if(!session)ws.close()},3000)
 ws.on('message',data=>{
 try{
 const msg=JSON.parse(data.toString())
 if(!session){
 clearTimeout(timer)
 let key=msg.resume
 if(!rooms.has(key)){if(rooms.size>=16)return ws.close();key=randomUUID();rooms.set(key,create())}
 session=rooms.get(key);session.ws?.close();session.ws=ws
 ws.send(JSON.stringify({key}));return
 }
 if(session.ws===ws&&session.queue.length<10&&msg?.type)session.queue.push(msg)
 }catch{ws.close()}
 })
 })
})
setInterval(()=>{
 for(const [key,r] of rooms){
 const live=r.ws?.readyState===1
 if(live)r.until=Date.now()+60000
 if(Date.now()>r.until){r.router.close();rooms.delete(key);continue}
 for(const m of r.queue.splice(0).sort((a:any,b:any)=>Number(b.type==='takeover')-Number(a.type==='takeover')))r.room.command('human',m)
 r.room.tick();r.router.update()
 if(live&&r.ws.bufferedAmount<64000)r.ws.send(JSON.stringify(r.room.s))
 }
},50/Number(process.env.TEST_SPEED||1))
http.listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port))
