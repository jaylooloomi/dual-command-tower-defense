import {createServer} from 'node:net'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
// Rules only, normal speed, and no AI agent, whatever the caller's environment says.
delete process.env.GAME_AGENT
Object.assign(process.env,{RULES_ONLY:'1',TEST_SPEED:'1',PORT:'5186'})
// Node prints errors in English; check the port first so the player sees a Chinese explanation.
const probe=createServer()
probe.once('error',error=>{
 if(error.code!=='EADDRINUSE')throw error
 console.error('')
 console.error('無法啟動：本機 5186 埠已被其他程式占用。')
 console.error('請先關閉其他已開啟的「雙路指揮」視窗（按 Ctrl+C 或直接關閉），')
 console.error('然後再雙擊 Play.cmd。若找不到原因，請重新開機後再試。')
 console.error('')
 // Set the code and let the process end: process.exit could cut off the message on a pipe.
 process.exitCode=1
})
probe.listen(5186,'127.0.0.1',()=>probe.close(()=>import('./server.ts')))
