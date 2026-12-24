import {test} from 'node:test'
import assert from 'node:assert/strict'
import {TacticalAudioEngine} from './src/audio.ts'

const VOLUME_KEY='dualCommand.sfxVolume'
const LAST_KEY='dualCommand.sfxLastVolume'

class Param{
 value=0
 setTargetAtTime(v:number){this.value=v;return this}
 setValueAtTime(v:number){this.value=v;return this}
 exponentialRampToValueAtTime(v:number){this.value=v;return this}
}

class Node{
 outputs:any[]=[]
 connect<T>(n:T){this.outputs.push(n);return n}
 disconnect(){}
}

function fakeStorage(init:Record<string,string>={}){
 const data=new Map(Object.entries(init))
 return {
  data,
  getItem:(k:string)=>data.has(k)?data.get(k)!:null,
  setItem:(k:string,v:string)=>{data.set(k,String(v))},
 }
}

function fakeContext(){
 const counts={oscillators:0,sources:0,suspends:0,resumes:0}
 const panners:any[]=[]
 const gains:any[]=[]
 const ctx:any={
  sampleRate:48000,currentTime:0,state:'running',destination:new Node(),counts,panners,gains,
  createGain(){const g:any=new Node();g.gain=new Param();gains.push(g);return g},
  createBuffer(_ch:number,len:number){return {getChannelData:()=>new Float32Array(len)}},
  createBufferSource(){counts.sources++;const s:any=new Node();s.start=()=>{};s.stop=()=>{};return s},
  createBiquadFilter(){const f:any=new Node();f.type='lowpass';f.frequency=new Param();f.Q=new Param();return f},
  createOscillator(){counts.oscillators++;const o:any=new Node();o.frequency=new Param();o.start=()=>{};o.stop=()=>{};return o},
  createStereoPanner(){const p:any=new Node();p.pan=new Param();panners.push(p);return p},
  resume(){counts.resumes++;return Promise.resolve()},
  suspend(){counts.suspends++;return Promise.resolve()},
 }
 return ctx
}

function makeEngine(opts:{storage?:any,hidden?:boolean}={}){
 const clock={t:1000}
 const screen={hidden:!!opts.hidden}
 const ctx=fakeContext()
 const storage=opts.storage??fakeStorage()
 const engine=new TacticalAudioEngine({
  createContext:()=>ctx,
  storage,
  isHidden:()=>screen.hidden,
  now:()=>clock.t,
 } as any)
 engine.unlock()
 return {engine,ctx,storage,clock,screen}
}

const near=(actual:number|null,expected:number)=>assert.ok(actual!==null&&Math.abs(actual-expected)<1e-9,`expected ${expected}, got ${actual}`)

test('volume 0, 50 and 100 map to silent, half and the current loudness',()=>{
 const {engine}=makeEngine()
 engine.setVolume(0)
 near(engine.outputLevel(),0)
 engine.setVolume(50)
 near(engine.outputLevel(),0.16)
 engine.setVolume(100)
 near(engine.outputLevel(),0.32)
})

test('toggle off is silent and toggle on returns to the volume before muting',()=>{
 const {engine}=makeEngine()
 engine.setVolume(50)
 assert.equal(engine.toggle(),false)
 assert.equal(engine.volume(),0)
 near(engine.outputLevel(),0)
 assert.equal(engine.toggle(),true)
 assert.equal(engine.volume(),50)
 near(engine.outputLevel(),0.16)
})

test('moving the slider up from zero turns sound back on at that volume',()=>{
 const {engine}=makeEngine()
 engine.setVolume(0)
 assert.equal(engine.isEnabled(),false)
 engine.setVolume(30)
 assert.equal(engine.isEnabled(),true)
 assert.equal(engine.toggle(),false)
 assert.equal(engine.toggle(),true)
 assert.equal(engine.volume(),30)
})

test('redrawing the same snapshot does not play its sounds again',()=>{
 const {engine}=makeEngine()
 const played:string[]=[]
 const playShot=engine.playShot.bind(engine)
 engine.playShot=(type:any,pan?:number)=>{played.push(type);playShot(type,pan)}
 const before={roomId:'r',tick:10,hp:20,skillReady:0,towers:[]}
 const now={...before,tick:11,towers:[{type:'gun' as const,shot:11,hit:{x:500}}]}
 engine.onSnapshot(before)
 engine.onSnapshot(now)
 engine.onSnapshot(now)
 engine.onSnapshot(now)
 assert.deepEqual(played,['gun'])
})

test('shots and core damage are panned by the snapshot position',()=>{
 const {engine,ctx}=makeEngine()
 const before={roomId:'r',tick:10,hp:20,skillReady:0,towers:[]}
 const now={...before,tick:11,hp:19,towers:[{type:'gun' as const,shot:11,hit:{x:200}}]}
 engine.onSnapshot(before)
 engine.onSnapshot(now)
 assert.ok(ctx.panners.some((p:any)=>Math.abs(p.pan.value+0.6)<1e-9),'gun shot panned to -0.6')
 assert.ok(ctx.panners.some((p:any)=>Math.abs(p.pan.value-0.88)<1e-9),'core damage panned to 0.88')
})

test('each tower type has its own shot throttle',()=>{
 const {engine,ctx,clock}=makeEngine()
 engine.playShot('gun')
 engine.playShot('slow')
 engine.playShot('gun')
 assert.equal(ctx.counts.oscillators,2)
 clock.t+=10
 engine.playShot('gun')
 assert.equal(ctx.counts.oscillators,2)
 clock.t+=50
 engine.playShot('gun')
 assert.equal(ctx.counts.oscillators,3)
})

test('the slider preview plays at most once per 350 ms',()=>{
 const {engine,ctx,clock}=makeEngine()
 engine.preview()
 assert.equal(ctx.counts.oscillators,1)
 clock.t+=100
 engine.preview()
 assert.equal(ctx.counts.oscillators,1)
 clock.t+=300
 engine.preview()
 assert.equal(ctx.counts.oscillators,2)
})

test('silent while the page is in the background',()=>{
 const {engine,ctx}=makeEngine({hidden:true})
 engine.playShot('gun')
 engine.playEmpPulse()
 engine.playAlarm(0)
 assert.equal(ctx.counts.oscillators,0)
})

test('saved settings persist across engines',()=>{
 const storage=fakeStorage()
 const first=makeEngine({storage}).engine
 first.setVolume(30)
 first.commitVolume()
 assert.equal(storage.data.get(VOLUME_KEY),'30')
 const reloaded=makeEngine({storage}).engine
 assert.equal(reloaded.volume(),30)
 reloaded.setVolume(0)
 reloaded.commitVolume()
 assert.equal(makeEngine({storage}).engine.volume(),0)
 assert.equal(makeEngine({storage}).engine.toggle(),true)
 assert.equal(makeEngine({storage}).engine.volume(),30)
})

test('dragging down to zero keeps the volume from before the drag',()=>{
 const storage=fakeStorage()
 const {engine}=makeEngine({storage})
 engine.setVolume(80)
 engine.commitVolume()
 for(const v of [61,40,22,9,1,0]) engine.setVolume(v)
 engine.commitVolume()
 assert.equal(engine.volume(),0)
 assert.equal(engine.toggle(),true)
 assert.equal(engine.volume(),80)
})

test('after a drag to zero and a reload, turning sound on returns to 80',()=>{
 const storage=fakeStorage()
 const {engine}=makeEngine({storage})
 engine.setVolume(80)
 engine.commitVolume()
 for(const v of [61,40,22,9,1,0]) engine.setVolume(v)
 engine.commitVolume()
 const reloaded=makeEngine({storage}).engine
 assert.equal(reloaded.volume(),0)
 assert.equal(reloaded.toggle(),true)
 assert.equal(reloaded.volume(),80)
})

test('muting remembers the volume from before the mute, even if not released',()=>{
 const {engine}=makeEngine()
 engine.setVolume(61)
 assert.equal(engine.toggle(),false)
 assert.equal(engine.toggle(),true)
 assert.equal(engine.volume(),61)
})

test('corrupt saved volume falls back to the default 100',()=>{
 for(const raw of ['','   ','abc','NaN','150','-5','12.5','1e2']){
  const storage=fakeStorage({[VOLUME_KEY]:raw})
  assert.equal(makeEngine({storage}).engine.volume(),100,`raw ${JSON.stringify(raw)}`)
 }
})

test('corrupt saved last-volume falls back to 100 when turning sound back on',()=>{
 for(const raw of ['','0','abc','101']){
  const storage=fakeStorage({[VOLUME_KEY]:'0',[LAST_KEY]:raw})
  const {engine}=makeEngine({storage})
  assert.equal(engine.toggle(),true)
  assert.equal(engine.volume(),100,`raw ${JSON.stringify(raw)}`)
 }
})

test('a storage that throws does not break the engine',()=>{
 const broken={getItem:()=>{throw new Error('denied')},setItem:()=>{throw new Error('denied')}}
 const {engine}=makeEngine({storage:broken})
 assert.equal(engine.volume(),100)
 assert.doesNotThrow(()=>engine.setVolume(40))
 assert.equal(engine.volume(),40)
})

test('a volume left unreleased before a reload is still remembered for the next reload',()=>{
 const storage=fakeStorage()
 makeEngine({storage}).engine.setVolume(20)
 const second=makeEngine({storage}).engine
 assert.equal(second.volume(),20)
 second.setVolume(0)
 const third=makeEngine({storage}).engine
 assert.equal(third.volume(),0)
 assert.equal(third.toggle(),true)
 assert.equal(third.volume(),20)
})

test('switching tabs suspends the audio, and coming back resumes it only when sound is on',()=>{
 const {engine,ctx,screen}=makeEngine()
 screen.hidden=true
 engine.visibilityChanged()
 assert.equal(ctx.counts.suspends,1)
 screen.hidden=false
 engine.visibilityChanged()
 assert.equal(ctx.counts.resumes,1)
 engine.setVolume(0)
 screen.hidden=true
 engine.visibilityChanged()
 screen.hidden=false
 engine.visibilityChanged()
 assert.equal(ctx.counts.suspends,2)
 assert.equal(ctx.counts.resumes,1)
})

test('muting silences the wind bed, which runs through the master gain',()=>{
 const {engine,ctx}=makeEngine()
 const [master,wind]=ctx.gains
 assert.ok(wind.outputs.includes(master),'wind routes into the master gain')
 engine.setVolume(50)
 assert.ok(Math.abs(master.gain.value-0.16)<1e-9)
 engine.setVolume(0)
 assert.equal(master.gain.value,0)
 assert.equal(engine.outputLevel(),0)
})

test('a drag that ends without a change event still leaves a restorable volume once the next drag starts',()=>{
 const {engine}=makeEngine()
 engine.setVolume(100)
 engine.commitVolume()
 engine.setVolume(20)
 // no change event (drag cancelled); the next pointerdown commits the volume current at that moment
 engine.commitVolume()
 engine.setVolume(0)
 assert.equal(engine.toggle(),true)
 assert.equal(engine.volume(),20)
})
