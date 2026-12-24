// node lab2b/page.mjs   The real page with the real server: map picker, switching time, layout at 1440 and 390.
import {execSync,spawn} from 'node:child_process'
import fs from 'node:fs'
import {chromium} from 'playwright'
const ref=process.env.REF||'origin/merge-2b-ridge',PORT=5189
fs.rmSync('lab2b/src',{recursive:true,force:true});fs.mkdirSync('lab2b/src');fs.mkdirSync('out',{recursive:true})
execSync(`git archive ${ref} | tar -x -C lab2b/src`)
execSync('npx vite build',{cwd:'lab2b/src',stdio:'inherit'})
const server=spawn(process.execPath,['server.ts'],{cwd:'lab2b/src',env:{...process.env,PORT:String(PORT),RULES_ONLY:'1'},stdio:'inherit'})
await new Promise(r=>setTimeout(r,2500))
const browser=await chromium.launch({args:['--use-angle=swiftshader-webgl','--enable-unsafe-swiftshader']})
try{
 for(const mobile of [false,true]){
  const name=mobile?'mobile':'desktop'
  const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile})
  page.setDefaultTimeout(40000)
  page.on('pageerror',e=>console.log('PAGE ERROR',name,e.message))
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//,r=>r.abort())
  await page.addInitScript(()=>{const d=window.requestAnimationFrame.bind(window);window.requestAnimationFrame=f=>setTimeout(()=>d(f),2500)})
  let s
  page.on('websocket',ws=>{if(ws.url().endsWith('/play'))ws.on('framereceived',({payload})=>{const d=JSON.parse(payload);if(d.phase)s=d})})
  const until=async(f,ms=40000)=>{const end=Date.now()+ms;while(!f()){if(Date.now()>end)throw Error('timeout '+f);await page.waitForTimeout(50)}}
  await page.goto(`http://127.0.0.1:${PORT}`)
  await until(()=>s?.phase==='ready')
  await page.waitForTimeout(6000)
  await page.screenshot({path:`out/page-${name}-1-ice.png`})
  const times=[]
  for(const id of ['ridge','ice','ridge']){
   times.push(await page.evaluate(id=>{const t=performance.now();document.querySelector(`[data-map="${id}"]`).click();return Math.round(performance.now()-t)},id))
   await page.waitForTimeout(3500)
  }
  console.log(name,'switch ms (click handler only)',JSON.stringify(times),'canvases',await page.locator('canvas').count())
  await page.waitForTimeout(6000)
  await page.screenshot({path:`out/page-${name}-2-ridge.png`})
  console.log(name,'boxes',JSON.stringify(await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,card:document.querySelector('.briefing-card').getBoundingClientRect().toJSON(),stage:document.querySelector('#briefing').getBoundingClientRect().toJSON(),opts:[...document.querySelectorAll('.map-option')].map(b=>{const r=b.getBoundingClientRect();return [Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)]}),title:document.title,name:document.querySelector('#station-name').textContent,tag:document.querySelector('#station-tag').textContent}))))
  await page.evaluate(()=>document.querySelector('#start').click())
  await until(()=>s.phase==='playing')
  console.log(name,'ridge flag',s.ridge)
  await page.waitForTimeout(4000)
  for(const slot of [2,4]){const p=await page.evaluate(i=>window.__stationProjectPad(i),slot);await page.locator('canvas')[mobile?'tap':'click']({position:p});await page.waitForTimeout(600)}
  await until(()=>s.towers.length===2,15000).catch(e=>console.log(name,e.message,JSON.stringify(s.towers)))
  await until(()=>s.last,40000)
  await page.waitForTimeout(7000)
  await page.evaluate(()=>{document.activeElement?.blur();scrollTo(0,0)})
  await page.screenshot({path:`out/page-${name}-3-play.png`})
  await page.close()
 }
}finally{await browser.close();server.kill()}
