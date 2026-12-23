import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import {mkdtempSync,readFileSync,readdirSync,writeFileSync,mkdirSync} from 'node:fs'
import {chromium} from 'playwright'

const archive=resolve('DualCommand-Windows-x64.zip')
const cwd=mkdtempSync(join(tmpdir(),'Dual Command 試玩-'))
const system=join(process.env.SystemRoot,'System32')
execFileSync(join(system,'tar.exe'),['-xf',archive,'-C',cwd],{windowsHide:true})
assert.deepEqual(readdirSync(join(cwd,'node_modules')).sort(),['ws','zod'])
const files=readdirSync(cwd,{recursive:true})
assert(!files.some(f=>/(^|[\\/])(\.env|\.git|router\.ts|evidence|test-results|station-playtest)/i.test(f)))
const browser=await chromium.launch({channel:'msedge'})
const server=spawn(join(cwd,'node.exe'),['launch.mjs'],{
 cwd,windowsHide:true,stdio:['ignore','pipe','inherit'],
 env:{Path:system,SystemRoot:process.env.SystemRoot,TEMP:tmpdir(),TMP:tmpdir(),GAME_AGENT:'Codex',TEST_SPEED:'6'}
})
try{
 await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('Portable server failed. Check port 5186.')})])
 const errors=[]
 const context=await browser.newContext()
 context.on('page',page=>page.on('pageerror',e=>errors.push(e.message)))
 context.setDefaultTimeout(12000)
 const home=await context.newPage()
 await home.goto(pathToFileURL(join(cwd,'START.html')).href)
 const opening=context.waitForEvent('page')
 await home.getByText('新玩家盲測',{exact:true}).click()
 const game=await opening
 await game.waitForFunction(()=>document.querySelector('#net')?.textContent.includes('已連線'))
 await game.selectOption('#sector','ridge')
 const request=game.waitForResponse(r=>r.url().endsWith('/combat.wav'))
 await game.click('#volume')
 const sound=await request
 assert(sound.ok()&&sound.headers()['content-type']==='audio/wav')
 const audioBytes=(await sound.body()).length
 assert.equal(audioBytes,readFileSync('public/combat.wav').length)
 await game.click('#start')
 await game.waitForSelector('#skip')
 await game.keyboard.press('1')
 await game.waitForFunction(()=>document.querySelector('#money').textContent.includes('120'))
 await game.click('#quick button:first-child')
 await game.waitForFunction(()=>document.querySelector('#last').textContent.includes('上路'))
 const downloading=game.waitForEvent('download')
 await game.getByText('匯出本機測試紀錄').click()
 const path=await (await downloading).path()
 const [record]=JSON.parse(readFileSync(path,'utf8'))
 assert(record.built&&record.ridge&&record.playerReroutes===1&&record.automated&&record.speed===1)
 await home.getByText('離線驗收表').click()
 await home.setInputFiles('#files',path)
 await home.waitForFunction(()=>document.querySelector('#count').textContent==='1 場')
 await home.locator('.sample select').first().selectOption(record.sampleId)
 assert.match(await home.locator('output').first().textContent(),/自動測試/)
 assert.deepEqual(errors,[])
 const report={date:new Date(),sha256:createHash('sha256').update(readFileSync(archive)).digest('hex'),
  browser:browser.version(),runtime:execFileSync(join(cwd,'node.exe'),['-v'],{encoding:'utf8'}).trim(),
  isolated:true,speed:record.speed,built:record.built,reroutes:record.playerReroutes,audioBytes,offlineForm:'reference only'}
 mkdirSync('test-results',{recursive:true})
 writeFileSync('test-results/package.json.log',JSON.stringify(report,null,2))
 console.log(report)
}finally{
 if(server.exitCode===null)server.kill()
 await browser.close()
}
