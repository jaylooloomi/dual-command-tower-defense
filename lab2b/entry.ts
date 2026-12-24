// Draws one map with a made-up battle: all 8 pads built, enemies on both lanes. Frames are driven by hand, only the kept ones are really drawn.
import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { mount } from './src/map'
import { stationCopy, stationMaps } from './src/src/scene/maps'
let camera: any, composer: any, draw = false, cb: any
const addPass = (EffectComposer.prototype as any).addPass
;(EffectComposer.prototype as any).addPass = function (p: any) { composer = this; if (p.camera) camera = p.camera; return addPass.call(this, p) }
const render = (EffectComposer.prototype as any).render
;(EffectComposer.prototype as any).render = function (...a: any[]) { if (draw) return render.apply(this, a) }
;(window as any).requestAnimationFrame = (f: any) => { cb = f; return 1 }
;(window as any).cancelAnimationFrame = () => {}
const types = ['gun', 'blast', 'slow', 'gun', 'slow', 'blast', 'gun', 'blast']
const enemies: any[] = []
let id = 1
for (const lane of ['upper', 'lower']) for (const [p, max] of [[0.06, 145], [0.14, 145], [0.235, 145], [0.265, 290], [0.3, 145], [0.42, 290], [0.55, 145], [0.63, 145], [0.72, 290], [0.8, 145], [0.9, 145], [0.96, 290]])
  enemies.push({ id: id++, lane, p, hp: max * 0.7, max, slow: 0 })
const base: any = { phase: 'playing', wave: 3, tick: 700, hp: 17, money: 200, plan: { lane: 'upper', batchSize: 3 }, last: { lane: 'lower', tick: 690, batchSize: 2 }, events: [], roomId: 'r', skillReady: 0, power: null, manual: false, skip: true, enemies,
  towers: types.map((type, slot) => ({ slot, type, level: 1 + (slot % 3), target: -1, shot: 0 })) }
;(window as any).setup = (id: 'ice' | 'ridge') => {
  const el = document.querySelector('#el') as HTMLElement
  const t0 = performance.now()
  const v = (window as any).__variant
  if (v) for (const k of Object.keys(v)) { const pal: any = stationMaps[id].palette; pal[k] = k === 'lights' || k === 'fog' || k === 'terrain' ? { ...pal[k], ...v[k] } : v[k] }
  const st = mount(el, stationMaps[id], () => {}, undefined, stationCopy[id].canvasLabel)
  let now = performance.now()
  const run = (n: number) => { for (let i = 0; i < n; i++) cb((now += 50)) }
  const shot = () => { draw = true; run(1); draw = false; return composer.renderer.domElement.toDataURL('image/png') }
  ;(window as any).pic = (name: string) => {
    if (name === 'ready') { st.update({ ...base, phase: 'ready', wave: 1, tick: 0, hp: 20, towers: [], enemies: [], plan: null, last: null, roomId: 'q' }, null, 'gun'); run(140); return shot() }
    st.update(base, null, 'gun')
    if (/^(tactical|top|cinematic)$/.test(name)) { st.setCameraPreset(name as any); run(140); return shot() }
    run(80)
    const look: Record<string, number[]> = { 'pad5-south': [-17.2, 15, 8, -17.2, 2, -12.5], 'pad5-side': [-34, 11, -6, -17.2, 2, -13], 'pad7': [12.4, 15, 10, 12.4, 2, -9], 'corner': [-19, 22, 34, -16, 2, 17], 'corner2': [18, 20, 34, 17, 2, 16] }
    const v = look[name]
    camera.position.set(v[0], v[1], v[2]); camera.lookAt(v[3], v[4], v[5]); camera.updateMatrixWorld()
    render.call(composer)
    return composer.renderer.domElement.toDataURL('image/png')
  }
  return Math.round(performance.now() - t0)
}
