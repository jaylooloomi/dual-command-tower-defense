import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { createArcticEnvironment, createProceduralTextures } from './src/scene/textures'
import { createPolarTerrain } from './src/scene/terrain'
import { createStationStructures } from './src/scene/structures'
import { TOWER_COLORS, createTowersSystem, type TowerType } from './src/scene/towers'
import { createEnemiesSystem } from './src/scene/enemies'
import { createVfxSystem } from './src/scene/vfx'
import { PAD_Y, WORLD_PADS } from './src/scene/coords'
import type { SceneMap } from './src/scene/maps'
import { audio } from './src/audio'

export type CameraPreset = 'tactical' | 'top' | 'cinematic'

export interface StationController {
  /** `preview` is the Shift+digit range preview pad, or null. */
  update: (state: any, selected: number | null, buildType: TowerType, preview?: number | null) => void
  setCameraPreset: (preset: CameraPreset) => void
  resetCamera: () => void
  setBloom: (enabled: boolean) => void
  /** Reduced motion (`true`): no camera drift or shake, snow and debris reduced, ambient animation frozen. */
  setMotion: (calm: boolean) => void
  /** Resolves once every effect program has been compiled, so the first shot or explosion does not stall. */
  ready: Promise<void>
  projectPadToViewport: (slot: number) => { x: number; y: number } | null
  /** The live scene graph, for scene-check.mjs to compare object poses and count GPU resources. */
  inspect: () => { scene: THREE.Scene }
  dispose: () => void
}

interface SphericalPose {
  theta: number // azimuth around target (0 = south looking north)
  phi: number // polar angle from +Y zenith (radians)
  radius: number
  targetX: number
  targetY: number
  targetZ: number
}

const CAMERA_PRESETS: Record<CameraPreset, SphericalPose> = {
  tactical: { theta: 0.0, phi: 0.67, radius: 92, targetX: 0, targetY: 1.2, targetZ: 1.8 },
  top: { theta: 0.0, phi: 0.14, radius: 96, targetX: 0, targetY: 1.0, targetZ: 0.4 },
  cinematic: { theta: -0.34, phi: 0.96, radius: 74, targetX: 3.5, targetY: 2.2, targetZ: 0.5 },
}

export function mount(
  el: HTMLElement,
  map: SceneMap,
  onPad: (id: number) => void,
  onHover: ((id: number | null) => void) | undefined,
  canvasLabel: string
): StationController {
  el.innerHTML = ''
  const palette = map.palette

  const initW = Math.max(el.clientWidth || 1000, 320)
  const initH = Math.max(el.clientHeight || Math.round(initW * 0.64), 200)

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
    alpha: false,
  })
  const gl = renderer.getContext()
  const dbgExt = gl.getExtension('WEBGL_debug_renderer_info')
  const rendererStr = dbgExt ? String(gl.getParameter(dbgExt.UNMASKED_RENDERER_WEBGL) || '') : ''
  const isSoftwareGpu = /swiftshader|llvmpipe|software|mesa offscreen/i.test(rendererStr)

  renderer.setPixelRatio(isSoftwareGpu ? 1 : Math.min(window.devicePixelRatio || 1, 2))
  renderer.setSize(initW, initH, false)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = isSoftwareGpu ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.08
  renderer.outputColorSpace = THREE.SRGBColorSpace

  const canvas = renderer.domElement
  canvas.style.width = '100%'
  canvas.style.height = '100%'
  canvas.style.display = 'block'
  canvas.setAttribute('aria-label', canvasLabel)
  el.appendChild(canvas)

  // Scene & Polar Twilight Atmosphere
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(palette.background)
  scene.fog = new THREE.FogExp2(palette.fog.color, palette.fog.density)

  // Procedural HDR Arctic Sky Environment Reflections
  // The PMREM output is a render target; keep the target so dispose() can release it, not just its texture.
  const envTarget = createArcticEnvironment(renderer, palette)
  scene.environment = envTarget.texture

  // Camera
  const camera = new THREE.PerspectiveCamera(38, initW / initH, 1.0, 420)

  // Post-Processing: Surgical Selective HDR Bloom (only true high-HDR plasma/explosions bloom, keeping silhouettes crisp)
  const composer = new EffectComposer(renderer)
  const renderPass = new RenderPass(scene, camera)
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(isSoftwareGpu ? Math.round(initW * 0.5) : initW, isSoftwareGpu ? Math.round(initH * 0.5) : initH),
    0.28,
    0.32,
    0.96
  )
  const outputPass = new OutputPass()
  composer.addPass(renderPass)
  composer.addPass(bloomPass)
  composer.addPass(outputPass)
  let bloomEnabled = true

  // --- STUDIO THREE-POINT + ARCTIC LIGHTING RIG ---
  const hemiLight = new THREE.HemisphereLight(palette.lights.hemi.sky, palette.lights.hemi.ground, palette.lights.hemi.intensity)
  scene.add(hemiLight)

  // Primary NW Cold Arctic Sun casting crisp soft shadows across bridges and turrets
  const sunLight = new THREE.DirectionalLight(palette.lights.sun.color, palette.lights.sun.intensity)
  sunLight.position.set(...palette.lights.sun.position)
  sunLight.castShadow = true
  const shadowSize = isSoftwareGpu ? 1024 : 2048
  sunLight.shadow.mapSize.set(shadowSize, shadowSize)
  sunLight.shadow.camera.near = 10
  sunLight.shadow.camera.far = 210
  sunLight.shadow.camera.left = -66
  sunLight.shadow.camera.right = 66
  sunLight.shadow.camera.top = 52
  sunLight.shadow.camera.bottom = -52
  sunLight.shadow.bias = -0.0005
  sunLight.shadow.normalBias = 0.04
  scene.add(sunLight)

  // Glacial SE Rim Backlight to carve metallic bevels and snow ridges
  const rimLight = new THREE.DirectionalLight(palette.lights.rim.color, palette.lights.rim.intensity)
  rimLight.position.set(...palette.lights.rim.position)
  scene.add(rimLight)

  // Subtle warm industrial ambient accent from the Southwest compound
  const warmFill = new THREE.DirectionalLight(palette.lights.warm.color, palette.lights.warm.intensity)
  warmFill.position.set(...palette.lights.warm.position)
  scene.add(warmFill)

  // --- BUILD 3D WORLD SYSTEMS ---
  const textures = createProceduralTextures()
  const terrain = createPolarTerrain(textures, map)
  const structures = createStationStructures(textures, terrain.sampleHeight, map)
  const towers = createTowersSystem(textures)
  const enemies = createEnemiesSystem(textures, map)
  const vfx = createVfxSystem(textures, map)

  scene.add(terrain.group, structures.group, towers.group, enemies.group, vfx.group)

  // --- SMOOTH DAMPED TACTICAL CAMERA STATE ---
  let activePreset: CameraPreset = 'tactical'
  const poseCur: SphericalPose = { ...CAMERA_PRESETS.tactical }
  const poseGoal: SphericalPose = { ...CAMERA_PRESETS.tactical }
  let shakeAmp = 0
  let calm = false
  const triggerShake = (amt: number) => {
    if (calm) return
    shakeAmp = Math.min(1.25, Math.max(shakeAmp, amt))
  }

  function applyCamera(time: number, dt: number, isReady: boolean) {
    // Reduced motion snaps to the goal pose: no easing, no drift, no shake.
    const smooth = calm ? 1 : Math.min(1, dt * 6.5)
    poseCur.theta += (poseGoal.theta - poseCur.theta) * smooth
    poseCur.phi += (poseGoal.phi - poseCur.phi) * smooth
    poseCur.radius += (poseGoal.radius - poseCur.radius) * smooth
    poseCur.targetX += (poseGoal.targetX - poseCur.targetX) * smooth
    poseCur.targetY += (poseGoal.targetY - poseCur.targetY) * smooth
    poseCur.targetZ += (poseGoal.targetZ - poseCur.targetZ) * smooth

    // Subtle atmospheric camera breathing on ready screen or cinematic view
    const driftTheta = calm
      ? 0
      : isReady
      ? Math.sin(time * 0.24) * 0.08
      : activePreset === 'cinematic'
      ? Math.sin(time * 0.28) * 0.12
      : 0
    const driftPhi = !calm && isReady ? Math.cos(time * 0.19) * 0.025 : 0

    const theta = poseCur.theta + driftTheta
    const phi = THREE.MathUtils.clamp(poseCur.phi + driftPhi, 0.1, 1.18)
    const r = poseCur.radius

    const sinPhi = Math.sin(phi)
    let cx = poseCur.targetX + r * sinPhi * Math.sin(theta)
    let cy = poseCur.targetY + r * Math.cos(phi)
    let cz = poseCur.targetZ + r * sinPhi * Math.cos(theta)

    // Damped procedural screen shake
    if (calm) shakeAmp = 0
    if (shakeAmp > 0.004) {
      shakeAmp *= Math.pow(0.008, dt)
      const s = shakeAmp * 0.95
      cx += (Math.random() - 0.5) * s
      cy += (Math.random() - 0.5) * s * 0.65
      cz += (Math.random() - 0.5) * s
    } else {
      shakeAmp = 0
    }

    camera.position.set(cx, cy, cz)
    camera.lookAt(poseCur.targetX, poseCur.targetY, poseCur.targetZ)
  }

  // --- RAYCASTER & POINTER INTERACTION (Left-click pads, Right/Middle-drag orbit, Wheel zoom) ---
  const raycaster = new THREE.Raycaster()
  const pointerNdc = new THREE.Vector2()
  let hoveredPad: number | null = null
  let isOrbiting = false
  let dragMoved = false
  let dragStartX = 0
  let dragStartY = 0

  function pickPad(clientX: number, clientY: number): number | null {
    const rect = canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1
    raycaster.setFromCamera(pointerNdc, camera)
    const hits = raycaster.intersectObjects(towers.hitMeshes, false)
    if (hits.length > 0) {
      const idx = hits[0].object.userData.padIndex
      if (typeof idx === 'number') return idx
    }
    return null
  }

  const onContextMenu = (e: MouseEvent) => e.preventDefault()

  const onPointerDown = (e: PointerEvent) => {
    audio.unlock()
    if (e.button === 2 || e.button === 1 || (e.button === 0 && e.shiftKey)) {
      isOrbiting = true
      dragMoved = false
      dragStartX = e.clientX
      dragStartY = e.clientY
      canvas.setPointerCapture(e.pointerId)
      return
    }
    if (e.button === 0) {
      const hit = pickPad(e.clientX, e.clientY)
      if (hit !== null) {
        audio.playUiTick()
        onPad(hit)
      }
    }
  }

  const onPointerMove = (e: PointerEvent) => {
    if (isOrbiting) {
      const dx = e.clientX - dragStartX
      const dy = e.clientY - dragStartY
      if (Math.hypot(dx, dy) > 3) dragMoved = true
      dragStartX = e.clientX
      dragStartY = e.clientY
      poseGoal.theta = THREE.MathUtils.clamp(poseGoal.theta - dx * 0.0055, -0.95, 0.95)
      poseGoal.phi = THREE.MathUtils.clamp(poseGoal.phi - dy * 0.0045, 0.12, 1.12)
      canvas.style.cursor = 'grabbing'
      return
    }
    const hit = pickPad(e.clientX, e.clientY)
    if (hit !== hoveredPad) {
      hoveredPad = hit
      canvas.style.cursor = hit !== null ? 'pointer' : 'default'
      onHover?.(hit)
      if (latestState) syncSceneFromState()
    }
  }

  const onPointerUp = (e: PointerEvent) => {
    if (isOrbiting) {
      isOrbiting = false
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId)
      canvas.style.cursor = hoveredPad !== null ? 'pointer' : 'default'
      void dragMoved
    }
  }

  const onPointerLeave = () => {
    if (!isOrbiting && hoveredPad !== null) {
      hoveredPad = null
      onHover?.(null)
      if (latestState) syncSceneFromState()
    }
  }

  const onWheel = (e: WheelEvent) => {
    e.preventDefault()
    poseGoal.radius = THREE.MathUtils.clamp(poseGoal.radius + e.deltaY * 0.045, 44, 118)
  }

  canvas.addEventListener('contextmenu', onContextMenu)
  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('pointerleave', onPointerLeave)
  canvas.addEventListener('wheel', onWheel, { passive: false })

  // --- RESPONSIVE RESIZE OBSERVER ---
  function handleResize() {
    const w = Math.max(el.clientWidth || 1000, 280)
    const h = Math.max(el.clientHeight || Math.round(w * 0.64), 180)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    renderer.setSize(w, h, false)
    composer.setSize(w, h)
    bloomPass.resolution.set(isSoftwareGpu ? Math.round(w * 0.5) : w, isSoftwareGpu ? Math.round(h * 0.5) : h)
  }
  const resizeObserver = new ResizeObserver(handleResize)
  resizeObserver.observe(el)

  // --- GAME STATE SYNCHRONIZATION & EVENT DIFFING ---
  let latestState: any = { phase: 'ready', wave: 1, tick: 0, hp: 20, towers: [], enemies: [] }
  let selectedSlot: number | null = null
  let currentBuildType: TowerType = 'gun'
  let previewSlot: number | null = null

  let prevRoomId = ''
  let prevHp = 20
  let prevSkillReady = 0
  let prevPower: string | null = null
  let prevPhase = 'ready'

  function syncSceneFromState() {
    const s = latestState
    if (!s) return

    // Shots, EMP pulses and core damage sound from the snapshot diff; redraws of the same snapshot stay silent
    audio.onSnapshot(s)

    // Detect fresh room / replay reset
    if (s.roomId && s.roomId !== prevRoomId) {
      prevRoomId = s.roomId
      prevHp = s.hp ?? 20
      prevSkillReady = s.skillReady ?? 0
      prevPower = s.power ?? null
      prevPhase = s.phase ?? 'ready'
      enemies.clear()
    }

    // Detect EMP Cryo Pulse activation
    if ((s.skillReady ?? 0) > prevSkillReady && s.phase === 'playing') {
      const pulseEvent = (s.events || []).find((e: any) => e.text?.includes('脈衝'))
      const lane: 'upper' | 'lower' = pulseEvent?.text?.includes('上路') ? 'upper' : 'lower'
      vfx.spawnEmpPulse(lane, triggerShake)
    }
    prevSkillReady = s.skillReady ?? 0

    // Detect Power Route Overdrive activation
    if (s.power && s.power !== prevPower && s.phase === 'playing') {
      vfx.spawnPowerSurge(s.power)
      audio.playPowerRoute()
    }
    prevPower = s.power ?? null

    // Detect Core HP loss
    if (typeof s.hp === 'number' && s.hp < prevHp) {
      structures.triggerCoreDamage()
      vfx.spawnCoreBreach(triggerShake)
    }
    prevHp = s.hp ?? prevHp

    // Detect Victory / Defeat fanfare
    if (s.phase !== prevPhase && (s.phase === 'won' || s.phase === 'lost')) {
      audio.playEndFanfare(s.phase === 'won')
    }
    prevPhase = s.phase ?? prevPhase

    // Sync Enemies first so towers can aim at updated enemy world positions
    enemies.sync(s.enemies || [], s.tick || 0, {
      onKill: (pos, isHeavy, isBoss) => {
        vfx.spawnExplosion(pos, isHeavy, triggerShake, isBoss ? 1.35 : 1)
        audio.playKill(isHeavy)
      },
      onHit: (pos, isBoss) => {
        vfx.spawnHitSparks(pos, 0xffdf99, isBoss ? 1.35 : 1)
      },
    })

    const tutorialHint =
      s.phase === 'playing' &&
      !s.skip &&
      !(s.towers && s.towers.length) &&
      (s.wave ?? 1) <= 1 &&
      (s.tick ?? 0) < 600

    // Sync Towers & trigger firing / construction VFX
    towers.sync(
      s.towers || [],
      {
        selected: selectedSlot,
        preview: previewSlot,
        hovered: hoveredPad,
        buildType: currentBuildType,
        tutorialHint,
        powerLane: s.power ?? null,
        playing: s.phase === 'playing',
        enemyWorldPositions: enemies.getWorldPositions(),
      },
      (shot) => {
        vfx.spawnTowerShot(shot.type, shot.from, shot.to, triggerShake)
      },
      (built) => {
        vfx.spawnBuildEffect(built.pos, built.upgraded, TOWER_COLORS[built.type])
        audio.playBuild(built.upgraded)
      }
    )
  }

  // --- MAIN 60FPS ANIMATION LOOP ---
  let rafId = 0
  let disposed = false
  let lastNow = performance.now()
  let elapsed = 0

  function animate(now: number) {
    rafId = requestAnimationFrame(animate)
    const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000))
    lastNow = now
    elapsed += dt

    const s = latestState || {}
    const isReady = s.phase === 'ready'

    applyCamera(elapsed, dt, isReady)
    // Reduced motion freezes the shader clocks (aurora, scan sweep, pulses) at zero; gameplay positions keep moving.
    const motionClock = calm ? 0 : elapsed
    terrain.update(motionClock)

    const enemyList = (s.enemies || []).filter((e: any) => e.p >= 0)
    const last = s.last
    const plannedLane: 'upper' | 'lower' | null =
      s.phase === 'ready' ? 'lower' : s.plan?.lane ?? null
    const upperReleased =
      enemyList.some((e: any) => e.lane === 'upper') ||
      (last?.lane === 'upper' && (s.tick ?? 0) - last.tick < 70)
    const lowerReleased =
      enemyList.some((e: any) => e.lane === 'lower') ||
      (last?.lane === 'lower' && (s.tick ?? 0) - last.tick < 70)
    const activeLane: 'upper' | 'lower' | null = last?.lane ?? plannedLane

    structures.update(elapsed, dt, {
      calm,
      hp: s.hp ?? 20,
      power: s.power ?? null,
      activeLane,
      plannedLane,
      upperReleased,
      lowerReleased,
      manual: !!s.manual,
    })
    enemies.update(motionClock, dt, camera, canvas.clientHeight || initH)
    towers.update(motionClock, dt, calm)
    vfx.update(elapsed, dt)

    if (bloomEnabled) {
      composer.render()
    } else {
      renderer.render(scene, camera)
    }
  }

  applyCamera(0, 0.016, true)
  // Pad hit meshes take their world matrix from the last frame drawn. Until the first frame
  // is drawn, a click on a pad misses every one of them, so compute the matrices now.
  camera.updateMatrixWorld()
  scene.updateMatrixWorld()
  rafId = requestAnimationFrame(animate)

  // --- SHADER WARM-UP ---
  // three.js links a shader program the first time a material needs it, and that frame stalls. Build one of every
  // effect that can appear later and compile them now. renderer.compile() walks the whole scene, hidden objects
  // included, so the warm group can stay hidden.
  const warmRoot = new THREE.Group()
  warmRoot.visible = false
  warmRoot.add(towers.warmup(), enemies.warmup(), vfx.warmup())
  scene.add(warmRoot)
  // Kept in the scene instead of removed and disposed: three.js frees a program when its last material goes,
  // so disposing the warm-up materials would make the first real use link the program again.
  let resolveReady!: () => void
  const disposal = new Promise<void>((resolve) => (resolveReady = resolve))
  const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
  async function warmShaders() {
    // Let the start panel paint before the first compile.
    await yieldToBrowser()
    // With bloom on, the scene is drawn into the composer's buffer, which links different programs, so both variants
    // are warmed: the one in use first, then the other one for a later bloom toggle.
    for (const useBloom of bloomEnabled ? [true, false] : [false, true]) {
      if (disposed) return
      renderer.setRenderTarget(useBloom ? composer.readBuffer : null)
      renderer.compile(scene, camera)
      renderer.setRenderTarget(null)
      await yieldToBrowser()
      // One real frame per variant: the bloom and output passes and the shadow maps link on their first render.
      if (disposed) return
      if (useBloom) composer.render()
      else renderer.render(scene, camera)
      await yieldToBrowser()
    }
  }
  const ready = Promise.race([disposal, warmShaders()])
  // A failure can precede the first click. Keep ready rejected for the start handler.
  void ready.catch(error => console.error('Scene warm-up failed', error))

  function projectPadToViewport(slot: number): { x: number; y: number } | null {
    const pad = WORLD_PADS[slot]
    if (!pad) return null
    const v = new THREE.Vector3(pad.x, PAD_Y + 0.5, pad.z)
    camera.updateMatrixWorld()
    v.project(camera)
    const rect = canvas.getBoundingClientRect()
    return {
      x: (v.x * 0.5 + 0.5) * rect.width,
      y: (-v.y * 0.5 + 0.5) * rect.height,
    }
  }

  // Expose projection helper for E2E & studio visual verification scripts
  ;(window as unknown as { __stationProjectPad?: (slot: number) => { x: number; y: number } | null }).__stationProjectPad =
    projectPadToViewport

  return {
    update(state, selected, buildType, preview = null) {
      latestState = state
      selectedSlot = selected
      currentBuildType = buildType
      previewSlot = preview
      syncSceneFromState()
    },
    setMotion(low) {
      calm = low
      vfx.setCalm(low)
    },
    ready,
    inspect: () => ({ scene }),
    setCameraPreset(preset) {
      activePreset = preset
      Object.assign(poseGoal, CAMERA_PRESETS[preset])
      audio.playUiTick()
    },
    resetCamera() {
      Object.assign(poseGoal, CAMERA_PRESETS[activePreset])
      audio.playUiTick()
    },
    setBloom(enabled) {
      bloomEnabled = enabled
      audio.playUiTick()
    },
    projectPadToViewport,
    dispose() {
      if (disposed) return
      disposed = true
      resolveReady()
      cancelAnimationFrame(rafId)
      resizeObserver.disconnect()
      canvas.removeEventListener('contextmenu', onContextMenu)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointerleave', onPointerLeave)
      canvas.removeEventListener('wheel', onWheel)

      // Release every geometry / material / material texture still attached to the scene graph
      scene.traverse((obj) => {
        const withGeometry = obj as THREE.Mesh
        if (withGeometry.geometry) withGeometry.geometry.dispose()
        const mats = Array.isArray(withGeometry.material) ? withGeometry.material : withGeometry.material ? [withGeometry.material] : []
        for (const mat of mats) {
          for (const value of Object.values(mat)) {
            if (value instanceof THREE.Texture) value.dispose()
          }
          mat.dispose()
        }
      })
      textures.dispose()
      sunLight.shadow.dispose()
      vfx.dispose()
      envTarget.dispose()
      outputPass.dispose()
      bloomPass.dispose()
      composer.dispose()
      renderer.renderLists.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()

      const globalWin = window as unknown as { __stationProjectPad?: unknown }
      if (globalWin.__stationProjectPad === projectPadToViewport) delete globalWin.__stationProjectPad
    },
  }
}
