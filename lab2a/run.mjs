// node lab2a/run.mjs <side>   Builds the 3D scene of one version in a headless page and writes what it contains, or runs the leak test.
import {execSync} from 'node:child_process'
import fs from 'node:fs'
import esbuild from 'esbuild'
import {chromium} from 'playwright'
const side=process.argv[2],ref=/main$/.test(side)?'origin/main':'origin/merge-2a-map-param'
fs.rmSync('lab2a/src',{recursive:true,force:true});fs.mkdirSync('lab2a/src')
execSync(`git archive ${ref} | tar -x -C lab2a/src`)
const swap=(f,a,b)=>{const s=fs.readFileSync(f,'utf8');if(!s.includes(a))throw new Error('not found: '+a);fs.writeFileSync(f,s.replace(a,b))}
if(side==='broken-sign')swap('lab2a/src/src/scene/maps.ts','x: 196','x: 197')
if(side==='broken-colour')swap('lab2a/src/src/scene/maps.ts','#09273a','#09273b')
if(side==='broken-route')swap('lab2a/src/geometry.ts','[270,104]','[271,104]')
const leak=side.startsWith('leak'),entry=(leak?'leak-':'entry-')+(ref==='origin/main'?'main':'branch')
const js=(await esbuild.build({entryPoints:[`lab2a/${entry}.ts`],bundle:true,write:false,format:'iife',platform:'browser'})).outputFiles[0].text
const browser=await chromium.launch({args:['--enable-unsafe-swiftshader','--js-flags=--expose-gc','--enable-precise-memory-info']})
const page=await browser.newPage({viewport:{width:1100,height:800}}),problems=[]
page.on('pageerror',e=>problems.push('page error: '+e.message))
page.on('console',m=>{if(/warning|error/.test(m.type())&&!/GPU stall|GL_CLOSE_PATH/.test(m.text()))problems.push(m.type()+': '+m.text().slice(0,160))})
await page.setContent('<!doctype html><body><div id="el" style="width:500px;height:320px"></div>')
await page.addScriptTag({content:js})
fs.mkdirSync('out',{recursive:true})
if(leak){
  const r=await page.evaluate(async()=>{
    const el=document.querySelector('#el'),heap=[],frame=()=>new Promise(r=>requestAnimationFrame(r))
    for(let i=0;i<20;i++){
      const c=mountOnce(el);c.update({phase:'playing',wave:1,tick:5,hp:20,towers:[{slot:0,type:'gun',level:1,target:-1,shot:0}],enemies:[{id:1,lane:'upper',p:.3,hp:30,max:34,slow:0}],events:[],roomId:'r'+i,skillReady:0,power:null,manual:false},null,'gun')
      await frame();await frame();c.dispose()
      await new Promise(r=>setTimeout(r,60));gc();heap.push(Math.round(performance.memory.usedJSHeapSize/1048576))
    }
    return {heapMB:heap,canvases:document.querySelectorAll('canvas').length,helper:typeof window.__stationProjectPad}
  })
  console.log('RESULT',side,JSON.stringify(r));console.log('RESULT',side,'browser messages:',problems.length,JSON.stringify([...new Set(problems)].slice(0,4)))
}else{
  await page.waitForFunction(()=>window.__done===true,null,{timeout:420000})
  const res=await page.evaluate(()=>window.__result)
  fs.writeFileSync(`out/${side}.json`,JSON.stringify(res))
  console.log('RESULT',side,'objects',res.stages.init.objects.length,'stages',Object.keys(res.stages).length,'dispose',JSON.stringify(res.disposeCheck),'messages',JSON.stringify([...new Set(problems)].slice(0,3)))
}
await browser.close()
