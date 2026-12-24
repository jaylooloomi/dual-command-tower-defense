import {test} from 'node:test'
import assert from 'node:assert/strict'
import {changes} from './src/sound.ts'

test('shots follow impact position, including missed snapshots, and do not repeat on redraw',()=>{
 const before={roomId:'first',tick:10,hp:20,skillReady:0,towers:[]}
 const now={...before,tick:12,hp:19,skillReady:610,towers:[
  {type:'gun' as const,shot:11,hit:{x:200}},
  {type:'slow' as const,shot:12,hit:{x:750}},
  {type:'blast' as const,shot:12,hit:{x:500}},
  {type:'gun' as const,shot:10,hit:{x:450}}
 ]}
 assert.deepEqual(changes(before,now),[
  {cue:'core',pan:.88},{cue:'pulse',pan:0},{cue:'gun',pan:-.6},
  {cue:'slow',pan:.5},{cue:'blast',pan:0}
 ])
 assert.deepEqual(changes(now,now),[])
 assert.deepEqual(changes(before,{...now,roomId:'new'}),[])
 assert.deepEqual(changes(before,{...now,tick:60}),[])
 assert.deepEqual(changes(undefined,now),[])
})
