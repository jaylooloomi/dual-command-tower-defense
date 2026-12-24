// node lab2b/scene.mjs <ice|ridge>   Pictures of one map, no game server.
import {execSync} from 'node:child_process'
import fs from 'node:fs'
import esbuild from 'esbuild'
import {chromium} from 'playwright'
const [map,variant]=process.argv.slice(2),ref=process.env.REF||'origin/merge-2b-ridge'
fs.rmSync('lab2b/src',{recursive:true,force:true});fs.mkdirSync('lab2b/src');fs.mkdirSync('out',{recursive:true})
execSync(`git archive ${ref} | tar -x -C lab2b/src`)
const js=(await esbuild.build({entryPoints:['lab2b/entry.ts'],bundle:true,write:false,format:'iife',platform:'browser'})).outputFiles[0].text
const browser=await chromium.launch({args:['--use-angle=swiftshader-webgl','--enable-unsafe-swiftshader']})
const page=await browser.newPage({viewport:{width:1240,height:820}})
page.on('pageerror',e=>console.log('PAGE ERROR',e.message))
page.on('console',m=>{if(/warning|error/.test(m.type())&&!/GPU stall|GL_CLOSE_PATH/.test(m.text()))console.log(m.type(),m.text().slice(0,160))})
await page.setContent('<!doctype html><body style="margin:0"><div id="el" style="width:1200px;height:768px"></div>')
await page.addScriptTag({content:js})
if(variant)await page.evaluate(v=>{window.__variant=v},JSON.parse(fs.readFileSync('lab2b/variants.json','utf8'))[variant])
console.log('mount ms',await page.evaluate(m=>setup(m),map))
const tag=map+(variant?'-'+variant:'')
for(const name of variant?['tactical','cinematic']:['tactical','top','cinematic','pad5-south','pad5-side','pad7','ready']){
  const t=Date.now(),url=await page.evaluate(n=>pic(n),name)
  fs.writeFileSync(`out/${tag}-${name}.png`,Buffer.from(url.split(',')[1],'base64'))
  console.log(name,Date.now()-t,'ms')
}
await browser.close()
