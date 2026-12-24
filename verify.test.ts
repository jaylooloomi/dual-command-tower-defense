import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {test} from 'node:test'
import assert from 'node:assert/strict'

test('verify.mjs fails when its build is killed by a signal',()=>{
 // The fake build kills itself with SIGKILL. On Linux (CI ubuntu) that gives a null exit code, which used to
 // make verify.mjs succeed. Windows has no SIGKILL, so the exit code is 1 there whatever verify.mjs does.
 const dir=mkdtempSync(join(tmpdir(),'verify-test-'))
 try{
  mkdirSync(join(dir,'node_modules','vite','bin'),{recursive:true})
  writeFileSync(join(dir,'node_modules','vite','bin','vite.js'),"process.kill(process.pid,'SIGKILL')\n")
  const verify=fileURLToPath(new URL('./verify.mjs',import.meta.url))
  const run=spawnSync(process.execPath,[verify],{cwd:dir,encoding:'utf8'})
  assert.notEqual(run.status,0,run.stdout+run.stderr)
 }finally{
  rmSync(dir,{recursive:true,force:true})
 }
})
