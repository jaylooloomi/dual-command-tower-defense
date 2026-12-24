// Cost of one drawn frame with and without a slow tower, and with the crystal's see-through setting removed.
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { mount } from './src/map'
import { stationCopy, stationMaps } from './src/src/scene/maps'
let composer: any, scene: any, draw = false, cb: any, links = 0
const link = WebGL2RenderingContext.prototype.linkProgram
WebGL2RenderingContext.prototype.linkProgram = function (p: any) { links++; return link.call(this, p) }
const addPass = (EffectComposer.prototype as any).addPass
;(EffectComposer.prototype as any).addPass = function (p: any) { composer = this; if (p.scene) scene = p.scene; return addPass.call(this, p) }
const render = (EffectComposer.prototype as any).render
;(EffectComposer.prototype as any).render = function (...a: any[]) { if (draw) return render.apply(this, a) }
;(window as any).requestAnimationFrame = (f: any) => { cb = f; return 1 }
;(window as any).cancelAnimationFrame = () => {}
;(window as any).perf = () => {
  const el = document.querySelector('#el') as HTMLElement
  const st = mount(el, stationMaps.ice, () => {}, undefined, stationCopy.ice.canvasLabel)
  let now = performance.now()
  const gl = composer.renderer.getContext()
  const frame = () => { draw = true; const t = performance.now(); cb((now += 50)); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); draw = false; return performance.now() - t }
  const mid = (a: number[]) => a.slice().sort((x, y) => x - y)[a.length >> 1]
  const base: any = { phase: 'playing', wave: 3, tick: 700, hp: 20, money: 0, plan: null, last: null, events: [], roomId: 'r', skillReady: 0, power: null, manual: false, skip: true, enemies: [] }
  const guns = [0, 1, 2, 3, 4, 5, 6].map((slot) => ({ slot, type: 'gun', level: 1, target: -1, shot: 0 }))
  const out: any = {}
  const run = (name: string, towers: any[], before?: () => void) => {
    st.update({ ...base, towers }, null, 'gun')
    before?.()
    const l0 = links, first = frame(), ls = links - l0, rest: number[] = []
    for (let i = 0; i < 24; i++) rest.push(frame())
    out[name] = { firstFrameMs: Math.round(first), medianMs: Math.round(mid(rest)), newPrograms: ls, drawCalls: composer.renderer.info.render.calls }
  }
  run('nothing built', [])
  run('7 guns', guns)
  run('7 guns + 1 slow', [...guns, { slot: 7, type: 'slow', level: 1, target: -1, shot: 0 }])
  run('same, crystal not see-through', [...guns, { slot: 7, type: 'slow', level: 1, target: -1, shot: 0 }], () => scene.traverse((o: any) => { if (o.material?.transmission) { o.material.transmission = 0; o.material.needsUpdate = true } }))
  run('7 guns + 1 blast', [...guns, { slot: 7, type: 'blast', level: 1, target: -1, shot: 0 }])
  return out
}
