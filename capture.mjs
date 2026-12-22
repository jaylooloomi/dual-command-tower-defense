import {chromium} from 'playwright'
const b=await chromium.launch({channel:'msedge'})
for(const width of [1440,390]){
const p=await b.newPage({viewport:{width,height:width===390?844:900}})
p.on('pageerror',e=>console.log(e.message))
await p.goto('http://127.0.0.1:'+(process.argv[3]||5186))
await p.waitForSelector('#gun',{timeout:10000})
await p.waitForTimeout(500)
await p.click('#start')
await p.waitForTimeout(320)
const c=await p.locator('canvas').boundingBox()
await p.mouse.click(c.x+.35*c.width,c.y+.606*c.height)
await p.waitForTimeout(7800)
console.log(await p.evaluate(()=>[document.body.scrollWidth,document.body.scrollHeight,document.querySelector('#last').textContent]))
if(!(await p.locator("#last").innerText()).includes("已放行"))throw Error("no release")
await p.screenshot({path:process.argv[2]+width+'.png'})
await p.close()
}
await b.close()
