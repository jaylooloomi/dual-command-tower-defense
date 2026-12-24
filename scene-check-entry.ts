// Browser side of scene-check.mjs: mounts only the 3D station (no server). First the ice map is mounted and disposed
// before its warm-up finishes, which must still resolve `ready`. Then the ridge map warms up and plays a fake match
// through every kind of effect, counting shader links. After warm-up, every link is a missed compile that would stall a frame.
// It also checks that reduced motion stops the ambient motion, and that repeated builds and removals do not keep GPU buffers.
import { mount, type StationController } from './map'
import { stationCopy, stationMaps } from './src/scene/maps'

let links = 0
const linkProgram = WebGL2RenderingContext.prototype.linkProgram
WebGL2RenderingContext.prototype.linkProgram = function (program: WebGLProgram) {
  links++
  return linkProgram.call(this, program)
}
let buffersLive = 0
const createBuffer = WebGL2RenderingContext.prototype.createBuffer
WebGL2RenderingContext.prototype.createBuffer = function () {
  buffersLive++
  return createBuffer.call(this)
}
const deleteBuffer = WebGL2RenderingContext.prototype.deleteBuffer
WebGL2RenderingContext.prototype.deleteBuffer = function (buffer: WebGLBuffer | null) {
  if (buffer) buffersLive--
  return deleteBuffer.call(this, buffer)
}

const el = document.getElementById('el')!
const timeout = <T,>(ms: number, value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms))
let station!: StationController

const frames = (n: number) =>
  new Promise<void>((resolve) => {
    let left = n
    const tick = () => (--left <= 0 ? resolve() : requestAnimationFrame(tick))
    requestAnimationFrame(tick)
  })

const base: any = {
  phase: 'playing',
  roomId: 'scene-check',
  seq: 1,
  wave: 3,
  tick: 700,
  hp: 20,
  money: 500,
  kills: 0,
  remaining: 8,
  deadlineTick: 760,
  plan: null,
  last: null,
  events: [],
  enemies: [],
  towers: [],
  skillReady: 0,
  power: null,
  manual: false,
  skip: true,
  guided: false,
  ridge: true,
  priority: 'first',
}

const enemy = (id: number, lane: 'upper' | 'lower', p: number, extra: any = {}) => ({
  id,
  lane,
  p,
  hp: 10,
  max: 12,
  slow: 0,
  ...extra,
})

const tower = (slot: number, type: string, level: number, shot = 0, hit?: { x: number; y: number }) => ({
  slot,
  type,
  level,
  target: -1,
  shot,
  hit,
})

// Pose of every object in the scene graph, keyed by uuid.
function poses(): Map<string, number[]> {
  const out = new Map<string, number[]>()
  station.inspect().scene.traverse((o) => {
    out.set(o.uuid, [o.position.x, o.position.y, o.position.z, o.rotation.x, o.rotation.y, o.rotation.z, o.scale.x, o.scale.y, o.scale.z])
  })
  return out
}
// Objects present in both snapshots whose pose differs, ignoring newly added objects.
function motionBetween(a: Map<string, number[]>, b: Map<string, number[]>) {
  let changed = 0
  for (const [id, pose] of b) {
    const before = a.get(id)
    if (before && pose.some((v, i) => Math.abs(v - before[i]) > 1e-9)) changed++
  }
  return changed
}

async function run() {
  // Disposing during warm-up must not leave `ready` pending, or anything waiting on it would hang.
  const early = mount(el, stationMaps.ice, () => {}, undefined, stationCopy.ice.canvasLabel)
  early.dispose()
  const disposeReady = await Promise.race([early.ready.then(() => true), timeout(5000, false)])

  const started = performance.now()
  station = mount(el, stationMaps.ridge, () => {}, undefined, stationCopy.ridge.canvasLabel)
  const warmed = await Promise.race([station.ready.then(() => true), timeout(90000, false)])
  // Without this, a stuck warm-up would let the steps run and report compiles that were really the warm-up's.
  if (!warmed) throw new Error('warm-up did not finish within 90 s: ready never resolved, so the check cannot tell warm-up from misses')
  const warmMs = Math.round(performance.now() - started)
  const warmLinks = links

  const steps: { name: string; links: number }[] = []
  let shot = 1
  let tick = base.tick
  const play = async (
    name: string,
    patch: any = {},
    opts: { selected?: number | null; preview?: number | null; type?: string } = {},
    settle = 2
  ) => {
    const before = links
    tick += 20
    const state = { ...base, tick, ...patch }
    station.update(state, opts.selected ?? null, (opts.type ?? 'gun') as any, opts.preview ?? null)
    await frames(settle)
    steps.push({ name, links: links - before })
  }

  await play('ready panel', { phase: 'ready', tick: 0, deadlineTick: 0 })
  await play('keyboard range preview, empty pad', {}, { preview: 3, type: 'blast' })
  await play('range preview of a built tower', { towers: [tower(0, 'gun', 1)] }, { preview: 0, type: 'slow' })
  await play('build gun, slow, blast at level 1', {
    towers: [tower(0, 'gun', 1), tower(1, 'slow', 1), tower(2, 'blast', 1)],
    events: [{ kind: '已執行', text: '建造', tick, x: 0 }],
  })
  await play('upgrade to level 2', { towers: [tower(0, 'gun', 2), tower(1, 'slow', 2), tower(2, 'blast', 2)] })
  await play('upgrade to level 3', { towers: [tower(0, 'gun', 3), tower(1, 'slow', 3), tower(2, 'blast', 3)] })
  await play('mouse hover ghost, empty pad', { towers: [tower(0, 'gun', 3)] })

  // Fire: one new shot per tower so each one plays its shot effect (beam, cryo beam, mortar shell).
  const aim = { x: 520, y: 300 }
  await play('fire from all three types', {
    towers: [tower(0, 'gun', 3, shot++, aim), tower(1, 'slow', 3, shot++, aim), tower(2, 'blast', 3, shot++, aim)],
  })
  await play('enemies: normal, heavy, icebreaker boss, frozen', {
    towers: [tower(0, 'gun', 3, shot++, aim), tower(1, 'slow', 3, shot++, aim), tower(2, 'blast', 3, shot++, aim)],
    enemies: [
      enemy(1, 'lower', 0.3),
      enemy(2, 'upper', 0.4, { heavy: true }),
      enemy(3, 'lower', 0.5, { heavy: true, boss: true, hp: 30, max: 60 }),
      enemy(4, 'upper', 0.2, { slow: 9999 }),
    ],
  })
  await play('hits and damage', {
    towers: [tower(0, 'gun', 3, shot++, aim), tower(1, 'slow', 3, shot++, aim), tower(2, 'blast', 3, shot++, aim)],
    enemies: [enemy(1, 'lower', 0.35, { hp: 4 }), enemy(2, 'upper', 0.4, { heavy: true, hp: 20 }), enemy(4, 'upper', 0.2, { slow: 9999 })],
  })
  await play('kills: normal and heavy', { kills: 2, enemies: [enemy(4, 'upper', 0.22, { slow: 9999 })] })
  await play('EMP pulse', { skillReady: tick + 600, events: [{ kind: '脈衝', text: '冰封脈衝 下路', tick }] })
  await play('power route surge', { power: 'upper' })
  await play('core damage and breach', { hp: 18, enemies: [enemy(5, 'lower', 0.96)] })
  await play('victory fanfare', { phase: 'won', hp: 18, enemies: [] })

  // Reduced motion: ambient motion stops, but a shot still fires and the turret still turns to its target.
  const threeTowers = [tower(0, 'gun', 3), tower(1, 'slow', 3), tower(2, 'blast', 3)]
  station.setMotion(true)
  await play('reduced motion on', { phase: 'playing', towers: [tower(0, 'gun', 3, shot++, aim)], enemies: [enemy(6, 'lower', 0.3)] })
  station.setCameraPreset('top')
  station.setBloom(false)
  await play('bloom off, top camera', { towers: [tower(0, 'slow', 3, shot++, aim)], enemies: [enemy(6, 'lower', 0.5)] })
  station.setBloom(true)
  station.setMotion(false)
  station.setCameraPreset('tactical')
  await play('full motion again, bloom on', { towers: [tower(1, 'blast', 3, shot++, aim)], enemies: [enemy(7, 'upper', 0.6)] })

  // Still frame: fixed enemy, same state, reduced motion: nothing in the scene may move between frames.
  const idle = { towers: threeTowers, enemies: [enemy(8, 'lower', 0.5)] }
  station.setMotion(true)
  await play('calm: idle, pads and decorations', { ...idle }, { preview: 4, type: 'slow' })
  await frames(30)
  const calmA = poses()
  await frames(12)
  const calmMoved = motionBetween(calmA, poses())
  // Control: the same scene with motion on must move, or the comparison proves nothing.
  station.setMotion(false)
  await frames(12)
  const fullMoved = motionBetween(calmA, poses())
  // Let the transition back to reduced motion settle before sampling the same rigs.
  station.setMotion(true)
  await frames(30)
  const scene = station.inspect().scene
  const effects = scene.getObjectByName('combat-effects')!
  const flash = scene.getObjectByName('combat-flash') as import('three').PointLight
  const recoil = new Map<import('three').Object3D, number>()
  scene.traverse(o => {
    if (o.name === 'tower-recoil') recoil.set(o, o.position.x)
  })
  const baseline = poses()
  await frames(4)
  const baselineMoved = motionBetween(baseline, poses())
  const priorEffects = new Set(effects.children)
  const fire = (id: number) => station.update({
    ...base, tick, ...idle, towers: [tower(0, 'gun', 3, id), ...threeTowers.slice(1)]
  }, null, 'slow', 4)
  fire(0) // negative control: no new shot
  const shotEffects = effects.children.filter(o => !priorEffects.has(o)).length
  const calmFlash = flash.intensity
  await frames(1)
  const turretRecoil = [...recoil].some(([o, x]) => o.position.x < x)
  station.setMotion(false)
  fire(shot++)
  const litFlash = flash.intensity
  station.setMotion(true)
  const clearedFlash = flash.intensity
  station.setMotion(false)

  // Build and remove: ten rounds of building, upgrading, enemies and clearing. Live buffers must stop growing after round 3.
  const liveAfterRound: number[] = []
  for (let round = 0; round < 10; round++) {
    for (const level of [1, 2, 3]) {
      await play(`round ${round}: towers level ${level}`, { towers: [tower(0, 'gun', level), tower(1, 'slow', level), tower(2, 'blast', level)] }, {}, 1)
    }
    await play(`round ${round}: enemies`, {
      towers: threeTowers,
      enemies: [enemy(1, 'lower', 0.3), enemy(2, 'upper', 0.4, { heavy: true }), enemy(3, 'lower', 0.5, { heavy: true, boss: true, hp: 30, max: 60 }), enemy(4, 'upper', 0.2, { slow: 9999 })],
    }, {}, 1)
    await play(`round ${round}: all removed`, { towers: [], enemies: [] }, {}, 2)
    liveAfterRound.push(buffersLive)
  }

  const after = links
  return {
    disposeReady,
    warmMs,
    warmLinks,
    linksAfterWarmup: after - warmLinks,
    totalLinks: after,
    calmMoved,
    fullMoved,
    baselineMoved, turretRecoil, shotEffects, calmFlash, litFlash, clearedFlash,
    liveAfterRound,
    steps,
  }
}

;(window as any).sceneCheck = run
