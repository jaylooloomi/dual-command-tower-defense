import {test} from 'node:test'
import assert from 'node:assert/strict'
import {TacticalAudioEngine} from './src/audio.ts'
import {VolumeGesture} from './src/volume-gesture.ts'

function fakeStorage(){
 const data=new Map<string,string>()
 return {getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,String(v))}}
}
function makeGesture(){
 const engine=new TacticalAudioEngine({createContext:()=>null,storage:fakeStorage(),isHidden:()=>false,now:()=>0} as any)
 return {engine,gesture:new VolumeGesture(engine)}
}

test('a finger drag cancelled by the system returns to the volume before the drag',()=>{
 const {engine,gesture}=makeGesture()
 engine.setVolume(80)
 gesture.pointerDown(1)
 engine.setVolume(40)
 gesture.pointerCancel(1)
 assert.equal(engine.volume(),80)
 assert.equal(engine.toggle(),false)
 assert.equal(engine.toggle(),true)
 assert.equal(engine.volume(),80)
})

test('a finished drag keeps the released volume',()=>{
 const {engine,gesture}=makeGesture()
 engine.setVolume(80)
 gesture.pointerDown(1)
 engine.setVolume(30)
 gesture.pointerUp(1)
 gesture.changed()
 engine.toggle()
 engine.toggle()
 assert.equal(engine.volume(),30)
})

test('keyboard steps remember the volume from before the first key press',()=>{
 const {engine,gesture}=makeGesture()
 engine.setVolume(60)
 gesture.keyDown()
 for(let v=59;v>=0;v--){
  engine.setVolume(v)
  gesture.changed()
 }
 assert.equal(engine.volume(),0)
 assert.equal(engine.toggle(),true)
 assert.equal(engine.volume(),60)
})

test('a new keyboard adjustment starts after focus leaves the slider',()=>{
 const {engine,gesture}=makeGesture()
 engine.setVolume(60)
 gesture.keyDown()
 engine.setVolume(50)
 gesture.changed()
 gesture.blur()
 gesture.keyDown()
 engine.setVolume(20)
 gesture.changed()
 engine.setVolume(0)
 assert.equal(engine.toggle(),true)
 assert.equal(engine.volume(),50)
})

test('a second finger does not take over a drag in progress',()=>{
 const {engine,gesture}=makeGesture()
 engine.setVolume(80)
 gesture.pointerDown(1)
 gesture.pointerDown(2)
 engine.setVolume(30)
 gesture.pointerCancel(2)
 assert.equal(engine.volume(),30)
 gesture.pointerCancel(1)
 assert.equal(engine.volume(),80)
})
