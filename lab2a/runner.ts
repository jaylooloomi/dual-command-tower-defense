import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'

// ---- deterministic randomness (same seed for both sides) ----
let rngState = 0x2a2a2a
Math.random = () => {
  rngState = (rngState + 0x6d2b79f5) | 0
  let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

// ---- no GPU drawing: render calls become no-ops, rAF is captured and driven manually ----
THREE.WebGLRenderer.prototype.render = function () {}
;(EffectComposer.prototype as any).render = function () {}
let frameCb: ((t: number) => void) | null = null
;(window as any).requestAnimationFrame = (cb: (t: number) => void) => {
  frameCb = cb
  return 1
}
;(window as any).cancelAnimationFrame = () => {}

// ---- capture scene graph & canvas gradient inputs ----
let lastScene: THREE.Scene | null = null
const origAdd = THREE.Object3D.prototype.add
;(THREE.Scene.prototype as any).add = function (...objs: any[]) {
  lastScene = this as THREE.Scene
  return origAdd.apply(this, objs as any)
}
const canvasLog: string[] = []
const origStop = CanvasGradient.prototype.addColorStop
CanvasGradient.prototype.addColorStop = function (o: number, c: string) {
  canvasLog.push(`stop ${o} ${c}`)
  return origStop.call(this, o, c)
}
const origLin = CanvasRenderingContext2D.prototype.createLinearGradient
CanvasRenderingContext2D.prototype.createLinearGradient = function (...a: number[]) {
  canvasLog.push(`lin ${a.join(',')}`)
  return origLin.apply(this, a as any)
}
const origRad = CanvasRenderingContext2D.prototype.createRadialGradient
CanvasRenderingContext2D.prototype.createRadialGradient = function (...a: number[]) {
  canvasLog.push(`rad ${a.join(',')}`)
  return origRad.apply(this, a as any)
}

// ---- hashing ----
function fnvBytes(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < bytes.length; i++) {
    h1 = Math.imul(h1 ^ bytes[i], 16777619)
    h2 = Math.imul(h2 + bytes[i] + i, 0x85ebca6b) ^ (h2 >>> 13)
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')
}
const enc = new TextEncoder()
const hashStr = (s: string) => fnvBytes(enc.encode(s))
const hashTyped = (a: ArrayBufferView) => fnvBytes(new Uint8Array(a.buffer, a.byteOffset, a.byteLength))
const texCache = new WeakMap<object, string>()
function texHash(t: any): string {
  if (texCache.has(t)) return texCache.get(t)!
  let h = ''
  const img = t.image
  if (img && typeof img.toDataURL === 'function') h = 'cv:' + hashStr(img.toDataURL())
  else if (img && img.data) h = 'px:' + hashTyped(img.data)
  else h = 'img:' + (img ? `${img.width}x${img.height}` : 'none')
  const rec = `${h}|${t.wrapS}|${t.wrapT}|${t.repeat.x},${t.repeat.y}|${t.flipY}|${t.colorSpace}|${t.minFilter}|${t.magFilter}`
  texCache.set(t, rec)
  return rec
}

const SKIP = new Set(['uuid', 'id', 'parent', 'children', 'version', 'onBeforeCompile', 'customProgramCacheKey', 'program', 'target', 'userData'])
function ser(v: any, depth = 0): any {
  if (v === null || v === undefined) return v
  const tv = typeof v
  if (tv === 'number') return Object.is(v, -0) ? '-0' : v
  if (tv === 'string' || tv === 'boolean') return v
  if (tv === 'function') return undefined
  if (v.isColor) return `C${v.r},${v.g},${v.b}`
  if (v.isTexture) return { tex: texHash(v) }
  if (v.isVector2 || v.isVector3 || v.isVector4 || v.isEuler || v.isQuaternion || v.isMatrix4 || v.isMatrix3) return v.toArray()
  if (ArrayBuffer.isView(v)) return 'T' + hashTyped(v as ArrayBufferView)
  if (Array.isArray(v)) return v.map((x) => ser(x, depth + 1))
  if (v.isObject3D) return undefined
  if (depth > 3) return undefined
  const out: Record<string, any> = {}
  for (const k of Object.keys(v)) {
    if (SKIP.has(k) || k.startsWith('_')) continue
    const r = ser(v[k], depth + 1)
    if (r !== undefined) out[k] = r
  }
  return out
}

function geoSig(g: any) {
  const attrs: Record<string, any> = {}
  for (const name of Object.keys(g.attributes).sort()) {
    const a = g.attributes[name]
    attrs[name] = { n: a.count, s: a.itemSize, norm: a.normalized, h: hashTyped(a.array) }
  }
  return {
    type: g.type,
    params: ser(g.parameters),
    attrs,
    index: g.index ? hashTyped(g.index.array) : null,
    bounds: g.boundingBox ? ser(g.boundingBox.min) + ser(g.boundingBox.max) : null,
    groups: ser(g.groups),
  }
}

function matSig(m: any) {
  const out: Record<string, any> = { type: m.type }
  for (const k of Object.keys(m)) {
    if (SKIP.has(k)) continue
    const v = m[k]
    if (typeof v === 'string' && (k.endsWith('Shader'))) out[k] = 'sh:' + hashStr(v)
    else {
      const r = ser(v, 1)
      if (r !== undefined) out[k] = r
    }
  }
  return out
}

function objSig(o: any) {
  const rec: Record<string, any> = {
    type: o.type,
    name: o.name,
    pos: o.position.toArray(),
    rot: [o.rotation.x, o.rotation.y, o.rotation.z, o.rotation.order],
    scale: o.scale.toArray(),
    matrix: Array.from(o.matrix.elements),
    visible: o.visible,
    cast: o.castShadow,
    recv: o.receiveShadow,
    order: o.renderOrder,
    children: o.children.length,
    userData: ser(o.userData, 1),
  }
  if (o.isLight) {
    rec.light = ser(
      { color: o.color, intensity: o.intensity, distance: o.distance, decay: o.decay, angle: o.angle, penumbra: o.penumbra, groundColor: o.groundColor },
      1
    )
    if (o.shadow) rec.shadow = { map: o.shadow.mapSize.x, near: o.shadow.camera.near, far: o.shadow.camera.far, bias: o.shadow.bias, nb: o.shadow.normalBias }
  }
  if (o.isGroup && !o.isMesh) rec.group = true
  if (o.geometry) rec.geometry = geoSig(o.geometry)
  if (o.material) rec.material = Array.isArray(o.material) ? o.material.map(matSig) : matSig(o.material)
  return rec
}

function dumpScene(s: THREE.Scene) {
  const objs: any[] = []
  const t0 = performance.now()
  s.traverse((o) => objs.push(objSig(o)))
  console.log('traverse ms ' + Math.round(performance.now() - t0) + ' objs ' + objs.length + ' texCacheTime?')
  return {
    objects: objs,
    background: ser(s.background),
    fog: s.fog ? { type: s.fog.type, color: ser((s.fog as any).color), density: (s.fog as any).density } : null,
    environment: !!s.environment,
    canvasLog: canvasLog.splice(0, canvasLog.length),
  }
}

// ---- drive the scene ----
export interface Cfg {
  mount: (el: HTMLElement, onPad: (id: number) => void) => { update: (s: any, sel: number | null, b: string) => void; dispose: () => void }
  lanePositionWorld: (lane: 'upper' | 'lower', p: number) => [number, number, number]
  laneHeading: (lane: 'upper' | 'lower', p: number) => number
}

function frames(n: number, start: number) {
  let t = start
  for (let i = 0; i < n; i++) {
    t += 16.667
    frameCb!(t)
  }
  return t
}

const base = { phase: 'playing', wave: 1, tick: 0, hp: 20, towers: [] as any[], enemies: [] as any[], events: [], skip: false, roomId: 'r1', skillReady: 0, power: null, manual: false }

export function run(cfg: Cfg) {
  const result: any = { stages: {}, probe: {}, dispose: null }
  const el = document.createElement('div')
  el.style.width = '1000px'
  el.style.height = '640px'
  document.body.appendChild(el)
  const tm = performance.now()
  const ctrl = cfg.mount(el, () => {})
  console.log('mount ms ' + Math.round(performance.now() - tm))
  const canvasEl = el.querySelector('canvas')
  result.canvasAttr = canvasEl?.getAttribute('aria-label') ?? null
  console.log('mounted')
  result.stages.init = dumpScene(lastScene!)
  console.log('init dumped')

  let t = 1000
  const stage = (name: string, state: any, n = 60) => {
    ctrl.update(state, null, 'gun')
    const tf = performance.now()
    t = frames(n, t)
    console.log('frames ms ' + Math.round(performance.now() - tf))
    console.log('stage ' + name + ' ticked')
    result.stages[name] = dumpScene(lastScene!)
    console.log('stage ' + name + ' dumped')
  }
  stage('ready-lower', { ...base, phase: 'ready', plan: null, last: null })
  stage('standby', { ...base, plan: null, last: null })
  stage('upper', { ...base, plan: { lane: 'upper' }, last: null })
  stage('lower-last', { ...base, plan: null, last: { lane: 'lower', tick: 5 }, tick: 6 })
  stage('upper-last', { ...base, plan: null, last: { lane: 'upper', tick: 5 }, tick: 6 })
  stage(
    'enemies',
    {
      ...base,
      tick: 40,
      wave: 2,
      towers: [
        { slot: 0, type: 'gun', level: 1, target: -1, shot: 0 },
        { slot: 3, type: 'slow', level: 2, target: -1, shot: 0 },
        { slot: 7, type: 'blast', level: 3, target: -1, shot: 0 },
      ],
      enemies: [
        { id: 1, lane: 'upper', p: 0.3, hp: 30, max: 34, slow: 0 },
        { id: 2, lane: 'lower', p: 0.7, hp: 80, max: 85, slow: 0 },
        { id: 3, lane: 'upper', p: 0.95, hp: 10, max: 145, slow: 0 },
      ],
    },
    120
  )

  const probe: any = { lane: {} as any }
  for (const lane of ['upper', 'lower'] as const) {
    const pts: any[] = []
    for (let i = 0; i <= 100; i++) {
      const p = i / 100
      try { pts.push([cfg.lanePositionWorld(lane, p), cfg.laneHeading(lane, p)]) } catch (e: any) { console.log('PROBE FAIL ' + lane + ' ' + p + ' ' + e.message); throw e }
    }
    pts.push([cfg.lanePositionWorld(lane, -0.2), cfg.laneHeading(lane, -0.2)])
    pts.push([cfg.lanePositionWorld(lane, 1.3), cfg.laneHeading(lane, 1.3)])
    probe.lane[lane] = pts
  }
  result.probe = probe
  result.stages.afterProbe = { n: 1 }

  result.disposeCheck = { hasCanvasBefore: !!el.querySelector('canvas'), pad: typeof (window as any).__stationProjectPad }
  try {
    ctrl.dispose()
    result.disposeCheck.ok = true
    result.disposeCheck.canvasAfter = !!el.querySelector('canvas')
    result.disposeCheck.padAfter = typeof (window as any).__stationProjectPad
    result.disposeCheck.sceneChildren = lastScene!.children.length
  } catch (e: any) {
    result.disposeCheck.ok = false
    result.disposeCheck.error = String(e && e.message)
  }
  ;(window as any).__result = result
  ;(window as any).__done = true
}
