import {mkdirSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {chromium} from 'playwright'

// Loads only the 3D station (no game server) and checks that every effect is compiled during warm-up on the ridge map,
// that disposing the ice map during its warm-up still resolves `ready`, that reduced motion stops the ambient motion
// (while turrets still aim and shots still show), and that repeated builds and removals do not keep GPU buffers alive.
// Usage: npm run test:scene (CI runs it after the build; output goes to test-results/).
const out=process.env.OUTPUT_DIR||'test-results'
mkdirSync(out,{recursive:true})
const server=await createServer({logLevel:'error',server:{host:'127.0.0.1',port:0,strictPort:false}})
await server.listen()
const base=server.resolvedUrls.local[0]
// Same GPU policy as e2e.mjs: CI has no GPU, so it draws with software WebGL.
const args=process.env.CI?['--use-angle=swiftshader-webgl','--enable-unsafe-swiftshader']:[]
const browser=await chromium.launch({channel:process.platform==='win32'?'msedge':undefined,args})
let report
try{
 const page=await browser.newPage({viewport:{width:1000,height:592}})
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.setDefaultTimeout(120000)
 await page.goto(base+'scene-check.html',{timeout:60000})
 report=await page.evaluate(()=>window.sceneCheck())
 await page.locator('#el canvas').screenshot({path:out+'/scene-check.png'})
 report.errors=errors
 for(const step of report.steps)console.log('SCENE',step.links?'MISS':'ok  ',String(step.links).padStart(3),step.name)
 console.log('SCENE warm-up',report.warmMs,'ms, links during warm-up',report.warmLinks,', links after warm-up',report.linksAfterWarmup)
 console.log('SCENE reduced motion: objects moved',report.calmMoved,'| full motion control',report.fullMoved,'| recoil',report.turretRecoil,'| effects',report.shotEffects,'| flash',report.calmFlash,report.litFlash,report.clearedFlash)
 console.log('SCENE live GPU buffers after each build/remove round',report.liveAfterRound.join(' '))
 writeFileSync(out+'/scene-check.json',JSON.stringify(report,null,2))
 assert.deepEqual(errors,[],'page errors')
 assert.equal(report.disposeReady,true,'ready did not resolve after dispose during warm-up')
 assert.equal(report.linksAfterWarmup,0,'shader programs compiled after warm-up')
 assert.equal(report.calmMoved,0,'reduced motion: objects still move between frames')
 assert.ok(report.fullMoved>0,'control failed: with motion on nothing moved, so the still-frame check proves nothing')
 assert.equal(report.baselineMoved,0,'scene was moving before firing')
 assert.equal(report.turretRecoil,true,'reduced motion: no turret recoil')
 assert.ok(report.shotEffects>0,'reduced motion: no shot effects')
 assert.equal(report.calmFlash,0,'reduced motion: shot lit the flash')
 assert.ok(report.litFlash>0,'control shot did not light the flash')
 assert.equal(report.clearedFlash,0,'switching to reduced motion left the flash lit')
 const memory=report.liveAfterRound
 for(let round=3;round<memory.length;round++)
  assert.ok(memory[round]<=memory[2],`GPU buffers grew after round 3: ${memory.join(' ')}`)
}finally{
 await browser.close()
 await server.close()
}
