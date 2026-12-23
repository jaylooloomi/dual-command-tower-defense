import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {cues,changes} from './sound.ts'

test('every clip fits its own interval and has a non-silent attack and clean tail',()=>{
 const wav=readFileSync('public/combat.wav')
 assert.equal(wav.toString('ascii',8,12),'WAVE')
 assert.equal(wav.readUInt16LE(22),1)
 assert.equal(wav.readUInt32LE(24),48000)
 assert.equal(wav.readUInt16LE(34),16)
 let end=0
 for(const [start,length] of Object.values(cues)){
  assert(start>=end)
  end=start+length
  const offset=44+Math.round(start*48000)*2
  const samples=Math.round(length*48000)
  let peak=0,attack=0
  for(let i=0;i<samples;i++){
   const n=Math.abs(wav.readInt16LE(offset+i*2))
   peak=Math.max(peak,n)
   if(i<2400)attack=Math.max(attack,n)
  }
  assert(peak>2000&&peak<32767&&attack>100)
  assert.equal(wav.readInt16LE(offset+(samples-1)*2),0)
 }
})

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
