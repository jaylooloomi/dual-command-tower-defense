import {mkdirSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {chromium} from 'playwright'

// Loads only the 3D station (no game server) and checks that every effect is compiled during warm-up on the ridge map,
// and that disposing the ice map during its warm-up still resolves `ready`.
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
 writeFileSync(out+'/scene-check.json',JSON.stringify(report,null,2))
 assert.deepEqual(errors,[],'page errors')
 assert.equal(report.disposeReady,true,'ready did not resolve after dispose during warm-up')
 assert.equal(report.linksAfterWarmup,0,'shader programs compiled after warm-up')
}finally{
 await browser.close()
 await server.close()
}
