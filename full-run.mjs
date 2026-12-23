import {chromium} from 'playwright'
import {mkdirSync,readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const out=process.env.OUTPUT_DIR||'test-results'
mkdirSync(out,{recursive:true})
const browser=await chromium.launch({channel:process.platform==='win32'?'msedge':undefined})
async function run(index){
 const page=await browser.newPage({viewport:{width:1440,height:900}})
 let state
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.on('websocket',ws=>ws.on('framereceived',({payload})=>{
  const data=JSON.parse(payload)
  if(data.phase)state=data
 }))
 const until=async check=>{
  const deadline=Date.now()+480000
  while(!check()){
   if(Date.now()>deadline||state?.phase==='lost')throw Error('Run '+index+' stalled at '+state?.tick)
   await page.waitForTimeout(150)
  }
 }
 try{
  await page.goto(process.env.GAME_URL+'/?playtest')
  await until(()=>state?.phase==='ready')
  await page.click('#start')
  await until(()=>state.phase==='playing')
  for(const [slot,type,cost] of [[0,'gun',60],[1,'blast',90],[2,'slow',70]]){
   await until(()=>state.money>=cost)
   await page.click('#'+type)
   await page.keyboard.press(String(slot+1))
   await until(()=>state.towers.length===slot+1)
  }
  for(const level of [2,3])for(const slot of [0,1,2]){
   await until(()=>state.money>=60*(level-1))
   await page.keyboard.press(String(slot+1))
   await page.click('#upgrade')
   await until(()=>state.towers[slot].level===level)
  }
  console.log('all upgrades',index,state.tick)
  for(let i=0;i<100;i++){
   await page.keyboard.press('Shift+Digit'+(1+i%8))
   await page.waitForTimeout(900)
  }
  await page.keyboard.press('Escape')
  await until(()=>state.phase==='won')
  const downloading=page.waitForEvent('download')
  await page.getByText('匯出本機測試紀錄').click()
  const path=out+'/full-'+index+'.json'
  await (await downloading).saveAs(path)
  const [report]=JSON.parse(readFileSync(path,'utf8'))
  console.log(index,report)
  assert(report.ended&&report.wave===5&&report.inputs>=100&&report.frames>1000)
  assert.deepEqual(errors,[])
 }finally{await page.close()}
}
try{
 const results=await Promise.allSettled([1,2,3].map(run))
 for(const r of results)if(r.status==='rejected'){console.error(r.reason);process.exitCode=1}
}finally{await browser.close()}
