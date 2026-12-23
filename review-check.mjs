import {chromium} from 'playwright'
import {mkdirSync,readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const browser=await chromium.launch({channel:process.platform==='win32'?'msedge':undefined})
const out='test-results'
mkdirSync(out,{recursive:true})
const errors=[]
async function page(url){
 const p=await browser.newPage({viewport:{width:1280,height:960}})
 p.setDefaultTimeout(8000)
 p.on('pageerror',error=>errors.push(error.message))
 await p.goto(url)
 return p
}
async function load(p,file,expected){
 await p.setInputFiles('#files',file)
 await p.waitForFunction(n=>document.querySelector('#count').textContent===n+' 場',expected)
}
async function download(p,button,name){
 const event=p.waitForEvent('download')
 await button.click()
 const path=out+'/'+name+'.json'
 await (await event).saveAs(path)
 return path
}
try{
 const local=new URL('./public/review.html',import.meta.url).href
 const base=process.env.GAME_URL
 const form=await page(local)
 assert.equal(await form.locator('.row').count(),8)
 await form.pdf({path:out+'/blank-review.pdf',format:'A4',margin:{top:'15mm',bottom:'15mm',left:'14mm',right:'14mm'}})
 await form.screenshot({path:out+'/review.png',fullPage:true})
 const game=await page(base+'/?playtest=phone')
 await game.waitForFunction(()=>document.querySelector('#net').textContent.includes('已連線'))
 await game.click('#start')
 await game.waitForSelector('#skip')
 await game.keyboard.press('1')
 await game.click('#quick button:first-child')
 await game.waitForFunction(()=>document.querySelector('#last').textContent.includes('上路'))
 const log=await download(game,game.getByText('匯出本機測試紀錄'),'phone-export')
 const [record]=JSON.parse(readFileSync(log,'utf8'))
 assert(record.fromStart&&record.automated&&record.speed===6&&record.built&&record.playerReroutes===1)
 // A child tab inherits sessionStorage, just like a duplicated game tab.
 const copied=game.waitForEvent('popup')
 await game.evaluate(()=>{window.open(location.href,'_blank')})
 const next=await copied
 next.on('pageerror',error=>errors.push(error.message))
 await game.waitForSelector('#transferred')
 assert.equal(await game.evaluate(()=>sessionStorage.getItem('seat')),null)
 await next.waitForFunction(()=>document.querySelector('#last').textContent.includes('上路'))
 const before=await download(game,game.getByText('匯出本機測試紀錄'),'handoff-before')
 await game.waitForTimeout(1350) // More than two normal reconnect delays.
 assert(await game.locator('#transferred').isVisible())
 assert(await next.locator('#take').isVisible())
 const after=await download(game,game.getByText('匯出本機測試紀錄'),'handoff-after')
 assert.equal(readFileSync(after,'utf8'),readFileSync(before,'utf8'))
 await next.click('#take')
 await next.waitForSelector('#release')
 await game.click('#fresh')
 await game.waitForFunction(()=>document.querySelector('#net').textContent.includes('已連線')&&document.querySelector('#start').offsetWidth>0)
 assert.notEqual(await game.evaluate(()=>sessionStorage.seat),await next.evaluate(()=>sessionStorage.seat))
 assert(await next.locator('#release').isVisible())
 console.log('PASS: duplicate tab, seat transfer, frozen export, independent restart')
 await next.close()
 await load(form,log,1)
 const row=i=>form.locator('.row').nth(i)
 const choose=(i,j,v)=>row(i).locator('select').nth(j).selectOption(v)
 await choose(0,0,record.sampleId)
 assert.match(await row(0).locator('output').textContent(),/自動測試/)
 // Synthetic fixtures stay in memory or the ignored test-results directory.
 const samples=Array.from({length:11},(_,i)=>({...record,sampleId:crypto.randomUUID(),speed:i===9?6:1,automated:false,
   phase:'won',ended:true,inputs:i===10?99:100,tick:6400,frames:19000,p95:i===8?34:25,wave:5}))
 const ids=samples.map(s=>s.sampleId)
 const file={name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify([...samples,samples[0]]))}
 await load(form,file,12)
 for(let i=0;i<5;i++){
  await choose(i,0,ids[i])
  await choose(i,1,'是')
  await choose(i,2,i===4?'有':'無')
 }
 assert.equal(await form.textContent('#blind'),'4 / 5　通過')
 await choose(4,0,ids[2])
 assert.match(await form.textContent('#blind'),/待驗收/)
 await choose(4,0,ids[4])
 await form.selectOption('#real','實體手機')
 for(const key of ['model','browser','hz'])await form.fill('#'+key,'fixture')
 await form.selectOption('#power','關')
 for(let i=5;i<8;i++){
  await choose(i,0,ids[i])
  await choose(i,1,'無')
  await choose(i,2,'正常')
 }
 assert.equal(await form.textContent('#mobile'),'3 / 3　通過')
 for(const [i,reason] of [[8,'幀時間超標'],[9,'非正常速度'],[10,'輸入不足']]){
  await choose(7,0,ids[i])
  assert.equal(await row(7).locator('output').textContent(),reason)
 }
 await row(0).locator('textarea').fill('fixture')
 const path=await download(form,form.locator('#save'),'synthetic-draft')
 const restored=await page(base+'/review.html')
 await load(restored,path,12)
 assert.equal(await restored.textContent('#blind'),'4 / 5　通過')
 assert.equal(await restored.locator('textarea').first().inputValue(),'fixture')
 await restored.setViewportSize({width:360,height:820})
 assert(await restored.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 await restored.setInputFiles('#files',{name:'invalid.json',mimeType:'application/json',buffer:Buffer.from('[{}]')})
 await restored.waitForFunction(()=>document.querySelector('#notice').textContent.includes('無法辨認'))
 assert.equal(await restored.textContent('#blind'),'4 / 5　通過')
 assert.deepEqual(errors,[])
 console.log('PASS: export, offline and hosted forms, deduplication, scoring, draft, narrow screen, invalid file')
}finally{await browser.close()}

