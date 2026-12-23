import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
const out=process.env.OUTPUT_DIR||'test-results'
mkdirSync(out,{recursive:true})
const browser=await chromium.launch({channel:process.platform==='win32'?'msedge':undefined})
try{
 for(const width of [360,390,768,1440]){
  const page=await browser.newPage({viewport:{width,height:900}})
  page.setDefaultTimeout(10000)
  const errors=[]
  page.on('pageerror',e=>errors.push(String(e)))
  await page.addInitScript(()=>{
   window.tones=[]
   const outputs=new WeakMap()
   const connect=AudioNode.prototype.connect
   AudioNode.prototype.connect=function(destination,...args){
    if(destination instanceof StereoPannerNode)outputs.set(this,destination)
    return connect.call(this,destination,...args)
   }
   const start=AudioBufferSourceNode.prototype.start
   AudioBufferSourceNode.prototype.start=function(...args){
    window.tones.push({clip:args[1],length:args[2],duration:this.buffer?.duration,pan:outputs.get(this)?.pan.value})
    window.bank=this.buffer
    return start.apply(this,args)
   }
  })
  await page.goto(process.env.GAME_URL+'/?playtest')
  await page.waitForSelector('canvas')
  await page.waitForFunction(()=>document.querySelector('#net').textContent.includes('已連線'))
  const loaded=page.waitForResponse(r=>r.url().endsWith('/ridge.webp'))
  await page.selectOption('#sector','ridge')
  const texture=await loaded
  assert(texture.ok()&&texture.headers()['content-type']==='image/webp')
  assert.equal(await page.evaluate(()=>performance.getEntriesByType('resource').some(e=>e.name.endsWith('/combat.wav'))),false)
  const sound=page.waitForResponse(r=>r.url().endsWith('/combat.wav'))
  await page.click('#volume')
  const bank=await sound
  assert(bank.ok()&&bank.headers()['content-type']==='audio/wav')
  await page.waitForFunction(()=>window.tones.length>0)
  await page.check('#reduce')
  await page.click('#start')
  await page.waitForFunction(()=>document.querySelector('#plan').textContent.includes('建塔後'))
  if(width===360)await page.waitForTimeout(6200)
  assert((await page.textContent('#hint')).includes('亮點'))
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await page.click('#take')
  await page.waitForFunction(()=>document.querySelector('#plan').textContent.includes('手動'))
  assert(!(await page.textContent('#hint')).includes('亮點'))
  await page.click('#release')
  await page.waitForFunction(()=>document.querySelector('#last').textContent.includes('下路'))
  for(let i=1;i<=8;i++){
   await page.keyboard.press('Shift+Digit'+i)
   await page.waitForTimeout(20)
  }
  await page.keyboard.press('1')
  await page.waitForFunction(()=>document.querySelector('#money').textContent.includes('120'))
  await page.waitForFunction(()=>window.tones.length>1)
  assert(await page.evaluate(()=>window.tones.every(t=>t.duration===6&&t.length>0)))
  const levels=await page.evaluate(async()=>{
   const shot=window.tones.find(t=>t.pan<0&&t.clip===0)
   if(!shot)return null
   const ctx=new OfflineAudioContext(2,24000,48000)
   const source=ctx.createBufferSource(),panner=ctx.createStereoPanner()
   source.buffer=window.bank
   panner.pan.value=shot.pan
   source.connect(panner).connect(ctx.destination)
   source.start(0,shot.clip,shot.length)
   const rendered=await ctx.startRendering()
   return [0,1].map(c=>Math.sqrt(rendered.getChannelData(c).reduce((sum,v)=>sum+v*v,0)/rendered.length))
  })
  assert(levels&&levels[0]>levels[1]&&levels[1]>0)
  console.log('left-side hit, stereo RMS',width,levels)
  if(width===1440){
   await page.locator('#volume').press('Home')
   const mutedCount=await page.evaluate(()=>window.tones.length)
   await page.waitForTimeout(650)
   assert.equal(await page.evaluate(()=>window.tones.length),mutedCount)
   assert.equal(await page.inputValue('#volume'),'0')
   await page.locator('#volume').press('End')
   await page.waitForFunction(n=>window.tones.length>n,mutedCount)
   assert.equal(await page.evaluate(()=>performance.getEntriesByType('resource').filter(e=>e.name.endsWith('/combat.wav')).length),1)
  }
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await page.screenshot({path:out+'/ridge-'+width+'.png',fullPage:true})
  const downloading=page.waitForEvent('download')
  await page.getByText('匯出本機測試紀錄').click()
  const report=await downloading
  const path=out+'/session-'+width+'.json'
  await report.saveAs(path)
  const {readFileSync}=await import('node:fs')
  const [summary]=JSON.parse(readFileSync(path,'utf8'))
  assert(summary.built&&summary.inputs>0&&summary.p95>0&&summary.ridge)
  assert.deepEqual(errors,[])
  console.log('ridge, manual, keyboard, layout passed',width)
  if(width===1440){
   await page.click('#retry')
   await page.waitForFunction(()=>document.querySelector('#plan').textContent.includes('建塔後'))
   await page.click('#skip')
   await page.locator('#replay').waitFor({state:'visible',timeout:90000})
   assert((await page.textContent('#hint')).includes('失守'))
   await page.click('#replay')
   await page.waitForFunction(()=>document.querySelector('#hp').textContent==='20/20')
   assert.equal(await page.inputValue('#sector'),'ridge')
   console.log('loss and replay passed')
  }
  await page.close()
 }
}finally{await browser.close()}
