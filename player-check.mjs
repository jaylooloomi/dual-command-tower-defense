// Player-facing checks only. No game imports, internal state or socket inspection.
import {chromium} from 'playwright'
import {mkdirSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const speed=Number(process.env.TEST_SPEED)
const mode=speed===1?'opening':'campaign'
const out=(process.env.OUTPUT_DIR||'test-results')+'/player'
mkdirSync(out,{recursive:true})
const browser=await chromium.launch({channel:process.platform==='win32'?'msedge':undefined})
const report={date:new Date(),browser:browser.version(),speed,automated:true,mode,runs:[]}
const save=()=>writeFileSync(out+'/'+mode+'.json',JSON.stringify(report,null,2))

async function play(name,sector,width,height,touch,task){
 const p=await browser.newPage({viewport:{width,height},hasTouch:touch,isMobile:touch})
 const row={name,sector,width,height,touch,checks:[],errors:[],pass:false}
 report.runs.push(row)
 p.on('pageerror',e=>row.errors.push(e.message))
 p.on('response',r=>{if(r.status()>=400)row.errors.push(r.status()+' '+new URL(r.url()).pathname)})
 p.setDefaultTimeout(12000)
 const shot=id=>p.screenshot({path:out+'/'+name+'-'+id+'.png'})
 const check=message=>{row.checks.push(message);console.log(name,message);save()}
 const visible=async(pattern,timeout=12000)=>{
  const item=p.getByText(pattern).first()
  await item.waitFor({state:'visible',timeout})
  return item.innerText()
 }
 const button=label=>p.getByRole('button',{name:label,exact:typeof label==='string'})
 const press=label=>button(label)[touch?'tap':'click']()
 const key=k=>p.keyboard.press(k)
 const money=async min=>{
  const value=p.getByText(/^⬡\s*\d+$/).first()
  const limit=Date.now()+45000
  while(Date.now()<limit){
   const n=Number((await value.innerText()).replace(/\D/g,''))
   if(n>=min)return
   await p.waitForTimeout(120)
  }
  throw Error('Insufficient visible resources for '+min)
 }
 try{
  await p.goto(process.env.GAME_URL)
  await visible(/守住核心，撐過五波/)
  assert(await button('接管閘門').isDisabled())
  await p.getByLabel('戰區',{exact:true}).selectOption({label:sector})
  await press(/開始防守/)
  await visible(/點亮點或按 1/)
  await task({p,press,visible,button,key,money,check,shot})
  assert.deepEqual(row.errors,[])
  row.pass=true
 }catch(e){
  row.errors.push(e.message)
  await shot('failure').catch(()=>{})
  process.exitCode=1
  console.error(name,e.message)
 }finally{save();await p.close()}
}
async function defend({p,press,visible,button,key,money,check,shot},slowFirst=false,compare=false){
 const order=slowFirst?['減速塔','範圍塔','單體塔']:['單體塔','範圍塔','減速塔']
 const cost={'單體塔':60,'減速塔':70,'範圍塔':90}
 for(const [index,name] of order.entries()){
  await money(cost[name])
  await press(new RegExp(name))
  await key(String(index+1))
  await visible(new RegExp(name+'已就緒'))
 }
 check('下路配置 '+order.join('、'))
 for(const level of [2,3])for(const i of [1,2,3]){
  await money(60*(level-1))
  await key(String(i))
  await press(/升級/)
  await visible(new RegExp('塔位\\s*'+i+'.*Lv\\.'+level))
  if(level===3)assert(await button('已滿級').isDisabled())
  await press('返回建造')
 }
 check('三塔升至三級，滿級無法重複扣款')
 await visible(/05\s*\/\s*05/,170000)
 await visible(/破冰重甲進入戰區/,120000)
 await shot('boss')
 const outcome=await visible(/(防守成功|核心失守).*擊破/,60000)
 check(outcome)
 const hp=await visible(/^\d+\/20$/)
 check('結算生命 '+hp)
 assert.equal(outcome.includes('核心失守'),hp==='0/20')
 if(!compare)assert.match(outcome,/防守成功/)
 await shot('result')
 await restart({press,visible,button,check})
}
async function restart({press,visible,button,check}){
 assert(await button(/接管閘門|交還班長/).isDisabled())
 await press('再戰一局')
 await visible(/^20\/20$/)
 await visible(/^⬡\s*180$/)
 await visible(/01\s*\/\s*05/)
 await visible(/等待首次放行/)
 check('重玩回到第一波、20 生命及 180 資源')
}
async function lose({press,visible,button,check,shot}){
 await press('略過')
 check(await visible(/核心失守.*擊破/,180000))
 await shot('result')
 await restart({press,visible,button,check})
}
const ice='極地中繼站',ridge='暮光裂谷'
async function openings(){
 // The two touch points were read from the rendered 360 × 740 and 390 × 844 screens.
 await play('touch',ice,360,740,true,async({p,press,visible,button,check,shot})=>{
  await p.touchscreen.tap(129,235)
  await visible(/建塔完成/)
  await visible(/^⬡\s*120$/)
  for(const text of ['走上路','走下路','少放']){
   const b=await button(text).boundingBox()
   assert(b&&b.x>=0&&b.y>=0&&b.y+b.height<=740&&b.x+b.width<=360)
  }
  await shot('built')
  await press('走上路')
  await visible(/計畫\s*上路\s*×\s*4/)
  check(await visible(/已放行\s*上路\s*×\s*4/))
  await shot('released')
  await p.getByLabel('調電與放行路線').selectOption({label:'上路'})
  await press('脈衝')
  await visible(/上路脈衝！/)
  assert(await button(/^脈衝\d+/).isDisabled())
  await press('調電')
  await visible(/上路供電/)
  assert(await button(/^上⚡/).isDisabled())
  check('首屏觸控建塔與改路、上路脈衝及調電、冷卻鎖定')
 })
 await play('chat',ridge,1440,900,false,async({p,key,visible,check})=>{
  await key('1')
  await visible(/建塔完成/)
  const msg=p.getByPlaceholder(/給班長指令/)
  await msg.press('2')
  assert.equal(await msg.inputValue(),'2')
  await msg.fill('上路少放')
  await msg.press('Enter')
  await visible(/計畫\s*上路\s*×\s*2/)
  await p.reload()
  await visible(/^⬡\s*120$/)
  check(await visible(/已放行\s*上路\s*×\s*2/))
  check('鍵盤建塔、文字改路及指定小批量，重整後仍依令放行')
 })
 await play('manual',ridge,390,844,true,async({p,press,visible,button,check,shot})=>{
  await press(/減速塔/)
  await p.touchscreen.tap(140,255)
  await visible(/^⬡\s*110$/)
  await press('接管閘門')
  await visible(/手動排程/)
  await p.getByLabel('調電與放行路線').selectOption({label:'上路'})
  const count=p.getByLabel('放行數量')
  await count.fill('7')
  assert(await button('放行所選路線').isDisabled())
  await count.fill('')
  await count.press('1')
  assert.equal(await count.inputValue(),'1')
  await press('集火重甲')
  await visible(/優先重甲/)
  await press('放行所選路線')
  check(await visible(/已放行\s*上路\s*×\s*1/))
  await visible(/^⬡\s*110$/)
  await shot('released')
  await press('交還班長')
  await visible(/岔口交還班長/)
  check('減速塔、接管、阻擋超量、重甲優先、手動放行、交還')
 })
 await play('retry',ice,768,1024,false,async({p,key,press,visible,check})=>{
  await press(/範圍塔/)
  await key('1')
  await visible(/^⬡\s*90$/)
  await press('重試')
  await visible(/^⬡\s*180$/)
  await visible(/點亮點或按 1/)
  await p.getByRole('checkbox',{name:'減少動態'}).check()
  await key('Shift+Digit1')
  await key('Escape')
  await visible(/^⬡\s*180$/)
  await key('1')
  await visible(/^⬡\s*120$/)
  await press('少放')
  await visible(/計畫\s*下路\s*×\s*2/)
  await press('走上路')
  check(await visible(/已放行\s*上路\s*×\s*2/))
  check('首波重試、資源重設、取消預覽、減少動態、先減量再改路')
 })
 await play('switch',ridge,1280,900,false,async({p,key,press,visible,check})=>{
  await key('1')
  await visible(/建塔完成/)
  for(const lane of ['上路','下路','上路'])await press('走'+lane)
  await visible(/^計畫\s*上路\s*×/)
  check(await visible(/已放行\s*上路\s*×\s*4/))
  assert.equal(await p.getByText(/局面已更新/).count(),0)
  await press('走下路')
  await visible(/計畫\s*下路/)
  await visible(/已放行\s*上路\s*×\s*4/)
  check('多次更改以最後指令為準，下一批改路不影響已放行敵人')
 })
}
try{
 if(mode==='campaign')await Promise.all([
  play('ice-win',ice,1440,900,false,defend),
  play('ridge-win',ridge,1280,900,false,x=>defend(x,true)),
  play('ridge-compare',ridge,1280,900,false,x=>defend(x,false,true)),
  play('ridge-loss',ridge,390,844,true,lose)
 ])
 else await openings()
}finally{await browser.close()}
