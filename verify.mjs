import {spawn} from 'node:child_process'
import {once} from 'node:events'

// Builds the client, starts the rules-only server on a spare port, runs the browser test,
// and always stops the server. Usage: npm run test:e2e
const port=process.env.VERIFY_PORT||'5199'
// CI has no GPU: software rendering takes most of the CPU, and the game server starves. CI runs at 1x and throttles drawing in e2e.mjs.
const env={...process.env,PORT:port,TEST_SPEED:process.env.LAB_SPEED||'1',RULES_ONLY:'1',GAME_URL:'http://127.0.0.1:'+port}
const build=spawn(process.execPath,['node_modules/vite/bin/vite.js','build'],{stdio:'inherit'})
const [buildCode]=await once(build,'exit')
if(buildCode!==0)process.exit(buildCode)
const server=spawn(process.execPath,['server.ts'],{env,stdio:['ignore','pipe','inherit']})
let code=1
try{
 const ready=await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('Server failed to start')})])
 console.log(String(ready).trim())
 const test=spawn(process.execPath,['e2e.mjs'],{env,stdio:'inherit'})
 ;[code]=await once(test,'exit')
}finally{
 server.kill()
}
process.exitCode=code??1
