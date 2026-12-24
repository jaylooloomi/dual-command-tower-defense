// Compares every version with main. The branch must be identical; each broken version must be caught.
import fs from 'node:fs'
const read=n=>JSON.parse(fs.readFileSync(`out/${n}.json`,'utf8')),main=read('main')
function diff(a,b,at='',out=[]){
  if(out.length>4000)return out
  if(typeof a!==typeof b||a===null||b===null||typeof a!=='object'){if(!Object.is(a,b))out.push(`${at}: ${JSON.stringify(a)?.slice(0,60)} -> ${JSON.stringify(b)?.slice(0,60)}`);return out}
  for(const k of new Set([...Object.keys(a),...Object.keys(b)]))diff(a[k],b[k],at+'/'+k,out)
  return out
}
let ok=true,values=0;const count=v=>{if(v&&typeof v==='object')Object.values(v).forEach(count);else values++};count(main.stages);count(main.probe)
console.log('RESULT values compared:',values,'objects per stage:',main.stages.init.objects.length)
for(const n of ['branch','broken-sign','broken-colour','broken-route']){
  const r=read(n),d=[...diff(main.stages,r.stages,'stages'),...diff(main.probe,r.probe,'probe')],want=n==='branch'?d.length===0:d.length>0
  ok&&=want;console.log('RESULT',want?'PASS':'FAIL',n,d.length===0?'identical to main':d.length+' differences, first: '+d[0])
}
process.exit(ok?0:1)
