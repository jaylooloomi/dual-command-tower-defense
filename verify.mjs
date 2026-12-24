import {spawn} from 'node:child_process'
import {once} from 'node:events'

// Builds the client, starts the rules-only server on a spare port, runs the browser test,
// and always stops the server. Usage: npm run test:e2e
const port=process.env.VERIFY_PORT||'5199'
// CI runs at 1x. On GitHub's Windows runners there is no GPU, so the browser's GPU process (priority -7, above normal) starves this server (priority 10, below normal); e2e.mjs lowers that process to below normal and throttles drawing when CI=true.
const env={...process.env,PORT:port,TEST_SPEED:process.env.CI?'1':'6',RULES_ONLY:'1',GAME_URL:'http://127.0.0.1:'+port}
const build=spawn(process.execPath,['node_modules/vite/bin/vite.js','build'],{stdio:'inherit'})
const [buildCode]=await once(build,'exit')
// A build killed by a signal has code null; process.exit(null) would report success.
if(buildCode!==0)process.exit(buildCode??1)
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
