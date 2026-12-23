import {chromium} from 'playwright'
import {mkdirSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const out=process.env.OUTPUT_DIR||'test-results'
mkdirSync(out,{recursive:true})
const browser=await chromium.launch({channel:process.platform==='win32'?'msedge':undefined})
const data=[]
try{
 for(const width of [1440,390])for(let round=1;round<=3;round++){
  const page=await browser.newPage({viewport:{width,height:900},isMobile:width===390,hasTouch:width===390})
  await page.goto(process.env.GAME_URL)
  await page.waitForFunction(()=>document.querySelector('#net').textContent.includes('已連線'))
  await page.click('#start')
  await page.waitForSelector('#skip')
  await page.keyboard.press('1')
  await page.waitForFunction(()=>document.querySelector('#money').textContent.includes('120'))
  await page.click('#blast')
  await page.keyboard.press('2')
  await page.waitForFunction(()=>document.querySelector('#money').textContent.includes('30'))
  const stats=await page.evaluate(async()=>{
   const dt=[]
   let last=0,done=false
   function frame(t){
    if(last)dt.push(t-last)
    last=t
    if(!done)requestAnimationFrame(frame)
   }
   requestAnimationFrame(frame)
   const buttons=document.querySelectorAll('#quick button')
   for(let i=0;i<100;i++){
    buttons[i%2].click()
    await new Promise(resolve=>setTimeout(resolve,105))
   }
   done=true
   dt.sort((a,b)=>a-b)
   return {inputs:100,frames:dt.length,p95:dt[Math.ceil(dt.length*.95)-1],max:dt.at(-1)}
  })
  assert(stats.frames>100)
  data.push({width,round,...stats})
  console.log(data.at(-1))
  writeFileSync(out+'/frames.json',JSON.stringify(data,null,2))
  await page.close()
 }
}finally{await browser.close()}
