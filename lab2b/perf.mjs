import {execSync} from 'node:child_process'
import fs from 'node:fs'
import esbuild from 'esbuild'
import {chromium} from 'playwright'
fs.rmSync('lab2b/src',{recursive:true,force:true});fs.mkdirSync('lab2b/src');fs.mkdirSync('out',{recursive:true})
execSync('git archive origin/merge-2b-ridge | tar -x -C lab2b/src')
const js=(await esbuild.build({entryPoints:['lab2b/perf-entry.ts'],bundle:true,write:false,format:'iife',platform:'browser'})).outputFiles[0].text
const browser=await chromium.launch({args:['--use-angle=swiftshader-webgl','--enable-unsafe-swiftshader']})
for(let round=1;round<=2;round++){
  const page=await browser.newPage({viewport:{width:1040,height:640}})
  page.on('pageerror',e=>console.log('PAGE ERROR',e.message))
  await page.setContent('<!doctype html><body style="margin:0"><div id="el" style="width:1000px;height:592px"></div>')
  await page.addScriptTag({content:js})
  const r=await page.evaluate(()=>perf())
  for(const [k,v] of Object.entries(r))console.log('PERF',round,k.padEnd(32),JSON.stringify(v))
  await page.close()
}
await browser.close()
