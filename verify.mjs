import {spawn} from 'node:child_process'
import {once} from 'node:events'
const full=process.argv.includes('--full')
const player=process.argv.includes('--player')
const campaign=process.argv.includes('--campaign')
const perf=full||process.argv.includes('--perf')
const port=process.env.VERIFY_PORT||'5199'
const env={...process.env,PORT:port,TEST_SPEED:perf||player?'1':'6',RULES_ONLY:'1',GAME_URL:'http://127.0.0.1:'+port}
const server=spawn(process.execPath,['server.ts'],{env,stdio:['ignore','pipe','inherit']})
try{
 const ready=await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('Server failed')})])
 console.log(String(ready))
 const scripts=player||campaign?['player-check.mjs']:full?['full-run.mjs']:perf?['frames.mjs']:process.argv.includes('--review')?['review-check.mjs']:process.argv.includes('--controls')?['acceptance.mjs']:['e2e.mjs','acceptance.mjs','review-check.mjs']
 for(const script of scripts){
  const test=spawn(process.execPath,[script],{env,stdio:'inherit'})
  const [code]=await once(test,'exit')
  if(code!==0)process.exitCode=1
 }
}finally{server.kill()}
