import test from 'node:test'
import assert from 'node:assert/strict'
import {position,pads} from './geometry.ts'
import {healthBars} from './health.ts'

for(const second of [false,true])test('two full batches keep bars clear of pads and one another, ridge='+second,()=>{
 for(let tick=0;tick<=650;tick++){
  const units=[]
  for(const lane of ['upper','lower'] as const)for(let i=0;i<6;i++){
   const p=tick/500-i*.052
   if(p>=0&&p<=1)units.push({...position(lane,p,second),hp:50,max:100,boss:i===5&&lane==='lower'})
  }
  const bars=healthBars(units)
  assert.equal(bars.length,units.length)
  const blockers=pads.map(({x,y})=>({left:x-38,right:x+38,top:y-38,bottom:y+38}))
  for(const {bounds:b} of bars){
   assert(b&&b.top>=0&&b.bottom<=640)
   for(const a of blockers)assert(a.right<=b.left||a.left>=b.right||a.bottom<=b.top||a.top>=b.bottom)
   blockers.push(b)
  }
 }
})
