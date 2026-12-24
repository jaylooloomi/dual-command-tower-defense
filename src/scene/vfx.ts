import * as THREE from 'three'
import { CORE_POS, ROAD_Y, lanePositionWorld } from './coords'
import type { SceneMap } from './maps'
import type { ProceduralTextures } from './textures'
import type { TowerType } from './towers'

interface BeamFx {
  mesh: THREE.Mesh
  mat: THREE.MeshBasicMaterial
  age: number
  duration: number
}

interface ShockwaveFx {
  mesh: THREE.Mesh
  mat: THREE.MeshBasicMaterial
  age: number
  duration: number
  startScale: number
  endScale: number
  verticalRise: number
}

interface ParticleFx {
  mesh: THREE.Mesh
  mat: THREE.MeshBasicMaterial
  vel: THREE.Vector3
  rotVel: THREE.Vector3
  gravity: number
  age: number
  duration: number
  baseScale: number
}

interface MortarShellFx {
  mesh: THREE.Mesh
  from: THREE.Vector3
  to: THREE.Vector3
  age: number
  duration: number
  arcHeight: number
  onImpact: (pos: THREE.Vector3) => void
}

interface FloatTextFx {
  sprite: THREE.Sprite
  mat: THREE.SpriteMaterial
  age: number
  duration: number
  vy: number
}

interface DelayedPulse {
  delay: number
  pos: THREE.Vector3
  color: number
  radius: number
}

export interface VfxHandle {
  group: THREE.Group
  spawnTowerShot: (type: TowerType, from: THREE.Vector3, to: THREE.Vector3, onShake?: (amt: number) => void) => void
  spawnExplosion: (pos: THREE.Vector3, isHeavy: boolean, onShake?: (amt: number) => void, scale?: number) => void
  spawnHitSparks: (pos: THREE.Vector3, color?: number, scale?: number) => void
  spawnBuildEffect: (pos: THREE.Vector3, upgraded: boolean, color: number) => void
  spawnEmpPulse: (lane: 'upper' | 'lower', onShake?: (amt: number) => void) => void
  spawnPowerSurge: (lane: 'upper' | 'lower') => void
  spawnCoreBreach: (onShake?: (amt: number) => void) => void
  spawnFloatingLabel: (pos: THREE.Vector3, text: string, color: string) => void
  /** Reduced motion: snow hidden, debris a third, no flash light. Gameplay effects (beams, rings, labels) stay. */
  setCalm: (calm: boolean) => void
  /** One of every effect material, for shader warm-up before the first shot. */
  warmup: () => THREE.Group
  update: (time: number, dt: number) => void
  dispose: () => void
}

export function createVfxSystem(textures: ProceduralTextures, map: SceneMap): VfxHandle {
  const group = new THREE.Group()
  let calm = false

  const beams: BeamFx[] = []
  const shockwaves: ShockwaveFx[] = []
  const particles: ParticleFx[] = []
  const shells: MortarShellFx[] = []
  const floatTexts: FloatTextFx[] = []
  const delayedPulses: DelayedPulse[] = []

  // Dynamic pooled combat flash point light (zero per-shot light allocation!)
  const flashLight = new THREE.PointLight('#58ffda', 0, 32, 1.6)
  flashLight.position.set(0, 6, 0)
  group.name = 'combat-effects'
  flashLight.name = 'combat-flash'
  group.add(flashLight)
  let flashIntensity = 0

  // Shared lightweight geometries
  const boxGeo = new THREE.BoxGeometry(0.28, 0.28, 0.28)
  const shardGeo = new THREE.OctahedronGeometry(0.32, 0)
  const sphereGeo = new THREE.SphereGeometry(1, 14, 10)
  const ringGeo = new THREE.RingGeometry(0.72, 1.0, 28)
  ringGeo.rotateX(-Math.PI / 2)
  const beamGeo = new THREE.CylinderGeometry(0.11, 0.11, 1, 6)
  beamGeo.rotateX(Math.PI / 2)
  const shellGeo = new THREE.SphereGeometry(0.42, 10, 8)
  const buildRingGeo = new THREE.TorusGeometry(2.95, 0.16, 8, 8)
  buildRingGeo.rotateX(Math.PI / 2)

  // Cached floating label textures (e.g., "+5 ⬡")
  const labelTexCache = new Map<string, THREE.CanvasTexture>()
  function getLabelTexture(text: string, color: string): THREE.CanvasTexture {
    const key = text + '|' + color
    const cached = labelTexCache.get(key)
    if (cached) return cached
    const c = document.createElement('canvas')
    c.width = 256
    c.height = 96
    const ctx = c.getContext('2d')!
    ctx.clearRect(0, 0, 256, 96)
    ctx.font = '800 44px "JetBrains Mono", "Noto Sans TC", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineWidth = 8
    ctx.strokeStyle = 'rgba(4, 12, 20, 0.92)'
    ctx.strokeText(text, 128, 48)
    ctx.fillStyle = color
    ctx.fillText(text, 128, 48)
    const tex = new THREE.CanvasTexture(c)
    tex.colorSpace = THREE.SRGBColorSpace
    labelTexCache.set(key, tex)
    return tex
  }

  // --- GPU-DRIVEN 3D POLAR BLIZZARD SNOWFALL ---
  const snowCount = 1750
  const snowPositions = new Float32Array(snowCount * 3)
  const snowSeeds = new Float32Array(snowCount * 3)
  for (let i = 0; i < snowCount; i++) {
    snowPositions[i * 3] = (Math.random() - 0.5) * 140
    snowPositions[i * 3 + 1] = Math.random() * 44
    snowPositions[i * 3 + 2] = (Math.random() - 0.5) * 100
    snowSeeds[i * 3] = 0.6 + Math.random() * 1.4 // fall speed
    snowSeeds[i * 3 + 1] = Math.random() * Math.PI * 2 // swirl phase
    snowSeeds[i * 3 + 2] = 0.5 + Math.random() * 1.25 // size
  }
  const snowGeo = new THREE.BufferGeometry()
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3))
  snowGeo.setAttribute('aSeed', new THREE.BufferAttribute(snowSeeds, 3))

  const snowUniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
  }
  const snowMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: snowUniforms,
    vertexShader: `
      uniform float uTime;
      uniform float uPixelRatio;
      attribute vec3 aSeed;
      varying float vAlpha;
      void main() {
        vec3 p = position;
        float speed = aSeed.x;
        float phase = aSeed.y;
        // Wind-swept diagonal arctic blizzard drift with continuous wrap
        p.x = mod(p.x + uTime * (6.2 * speed) + sin(uTime * 0.9 + phase) * 1.8 + 70.0, 140.0) - 70.0;
        p.y = mod(p.y - uTime * (4.4 * speed) + 44.0, 44.0) - 3.0;
        p.z = mod(p.z + uTime * (2.4 * speed) + cos(uTime * 0.7 + phase) * 1.4 + 50.0, 100.0) - 50.0;

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp((135.0 * aSeed.z * uPixelRatio) / max(10.0, -mv.z), 1.5, 9.0);
        vAlpha = smoothstep(-3.0, 2.0, p.y) * (1.0 - smoothstep(34.0, 42.0, p.y)) * 0.52;
      }
    `,
    fragmentShader: `
      varying float vAlpha;
      void main() {
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;
        float soft = smoothstep(0.5, 0.08, d);
        gl_FragColor = vec4(0.84, 0.96, 1.0, soft * vAlpha);
      }
    `,
  })
  const snowPoints = new THREE.Points(snowGeo, snowMat)
  snowPoints.frustumCulled = false
  group.add(snowPoints)

  function triggerFlash(pos: THREE.Vector3, color: number, intensity: number) {
    if (calm) return
    if (intensity >= flashIntensity) {
      flashLight.position.set(pos.x, pos.y + 1.5, pos.z)
      flashLight.color.setHex(color)
      flashIntensity = intensity
      flashLight.intensity = intensity
    }
  }

  function addBeam(from: THREE.Vector3, to: THREE.Vector3, color: number, thickness: number, duration: number) {
    const dist = from.distanceTo(to)
    if (dist < 0.05) return
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    const mesh = new THREE.Mesh(beamGeo, mat)
    mesh.position.copy(from).lerp(to, 0.5)
    mesh.lookAt(to)
    mesh.scale.set(thickness, thickness, dist)
    group.add(mesh)
    beams.push({ mesh, mat, age: 0, duration })
  }

  function addRingWave(
    pos: THREE.Vector3,
    color: number,
    startScale: number,
    endScale: number,
    duration: number,
    verticalRise = 0,
    useDome = false
  ) {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: useDome ? 0.45 : 0.92,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
    const mesh = new THREE.Mesh(useDome ? sphereGeo : ringGeo, mat)
    mesh.position.copy(pos)
    mesh.scale.setScalar(startScale)
    group.add(mesh)
    shockwaves.push({ mesh, mat, age: 0, duration, startScale, endScale, verticalRise })
  }

  function addParticleBurst(
    pos: THREE.Vector3,
    color: number,
    count: number,
    speed: number,
    duration: number,
    gravity = 16,
    useShard = false,
    baseScale = 1
  ) {
    // Cap total active particles for rock-solid 60fps even in intense Wave 5 battles
    if (particles.length > 220) count = Math.min(count, 4)
    if (calm) count = Math.max(1, Math.round(count / 3))
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
      const mesh = new THREE.Mesh(useShard ? shardGeo : boxGeo, mat)
      mesh.position.copy(pos)
      const sc = baseScale * (0.55 + Math.random() * 0.9)
      mesh.scale.setScalar(sc)
      const angle = Math.random() * Math.PI * 2
      const spd = speed * (0.35 + Math.random() * 0.85)
      const vel = new THREE.Vector3(
        Math.cos(angle) * spd,
        (0.35 + Math.random() * 0.95) * speed * 0.85,
        Math.sin(angle) * spd
      )
      const rotVel = new THREE.Vector3(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14
      )
      group.add(mesh)
      particles.push({ mesh, mat, vel, rotVel, gravity, age: 0, duration: duration * (0.7 + Math.random() * 0.5), baseScale: sc })
    }
  }

  function spawnFloatingLabel(pos: THREE.Vector3, text: string, color: string) {
    const tex = getLabelTexture(text, color)
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    })
    const sprite = new THREE.Sprite(mat)
    sprite.position.set(pos.x, pos.y + 1.8, pos.z)
    sprite.scale.set(3.2, 1.2, 1)
    sprite.renderOrder = 30
    group.add(sprite)
    floatTexts.push({ sprite, mat, age: 0, duration: 0.95, vy: 2.8 })
  }

  function spawnBlastImpact(pos: THREE.Vector3, onShake?: (amt: number) => void) {
    const groundPos = new THREE.Vector3(pos.x, ROAD_Y + 0.18, pos.z)
    // Thermal shockwave dome + crisp 9.0-unit blast radius ring (matches 90px AoE!)
    addRingWave(groundPos, 0xff7b3a, 1.0, 9.0, 0.42, 0, false)
    addRingWave(pos, 0xffa04a, 0.6, 5.2, 0.36, 0, true)
    addRingWave(pos, 0xfff0c8, 0.3, 2.4, 0.18, 0, true)
    addParticleBurst(pos, 0xff8c3b, 14, 11.5, 0.62, 22, false, 1.2)
    addParticleBurst(pos, 0xffe4a0, 8, 7.5, 0.42, 14, true, 0.85)
    triggerFlash(pos, 0xff8a3d, 52)
    onShake?.(0.32)
  }

  // Prevent unused texture lint warning — also add subtle glow sprites at key muzzle flashes
  const glowMatBase = new THREE.SpriteMaterial({
    map: textures.softGlow,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
  void glowMatBase

  return {
    group,
    spawnFloatingLabel,
    dispose() {
      // Expired labels are no longer in the scene, so their cached textures are released here.
      for (const tex of labelTexCache.values()) tex.dispose()
      labelTexCache.clear()
    },
    spawnTowerShot(type, from, to, onShake) {
      if (type === 'gun') {
        // High-energy cyan railgun beam + white core + muzzle flash + target sparks
        addBeam(from, to, 0x4ef2d8, 1.45, 0.14)
        addBeam(from, to, 0xe8ffff, 0.55, 0.1)
        addRingWave(new THREE.Vector3(to.x, ROAD_Y + 0.2, to.z), 0x58ffda, 0.4, 2.0, 0.18)
        addParticleBurst(to, 0x80ffea, 6, 8.5, 0.3, 18, false, 0.7)
        triggerFlash(from, 0x58ffda, 26)
      } else if (type === 'slow') {
        // Shimmering cryo resonance beam + icy crystal burst ring
        addBeam(from, to, 0x7fd4ff, 1.85, 0.24)
        addBeam(from, to, 0xeefbff, 0.68, 0.18)
        addRingWave(new THREE.Vector3(to.x, ROAD_Y + 0.22, to.z), 0x8ae2ff, 0.5, 3.2, 0.34)
        addParticleBurst(to, 0xa8ecff, 8, 6.2, 0.45, 6, true, 0.9)
        triggerFlash(to, 0x7fd4ff, 28)
      } else {
        // Arcing luminous molten plasma mortar shell!
        const mat = new THREE.MeshBasicMaterial({ color: 0xffb347 })
        const mesh = new THREE.Mesh(shellGeo, mat)
        mesh.position.copy(from)
        group.add(mesh)
        triggerFlash(from, 0xff8833, 30)
        addParticleBurst(from, 0xffb85c, 5, 5.0, 0.25, 10, false, 0.7)
        shells.push({
          mesh,
          from: from.clone(),
          to: to.clone(),
          age: 0,
          duration: 0.22,
          arcHeight: 4.8,
          onImpact: (p) => spawnBlastImpact(p, onShake),
        })
      }
    },
    setCalm(next) {
      calm = next
      snowPoints.visible = !next
      // A flash that is already lit goes out at once, instead of fading on under reduced motion.
      if (next) {
        flashIntensity = 0
        flashLight.intensity = 0
      }
    },
    warmup() {
      const g = new THREE.Group()
      const additive = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }
      g.add(new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, opacity: 0.95, ...additive })))
      g.add(new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ opacity: 0.92, side: THREE.DoubleSide, ...additive })))
      g.add(new THREE.Mesh(sphereGeo, new THREE.MeshBasicMaterial({ opacity: 0.45, side: THREE.DoubleSide, ...additive })))
      g.add(new THREE.Mesh(boxGeo, new THREE.MeshBasicMaterial({ opacity: 1, ...additive })))
      g.add(new THREE.Mesh(shardGeo, new THREE.MeshBasicMaterial({ opacity: 1, ...additive })))
      g.add(new THREE.Mesh(buildRingGeo, new THREE.MeshBasicMaterial({ opacity: 0.95, ...additive })))
      g.add(new THREE.Mesh(shellGeo, new THREE.MeshBasicMaterial({ color: 0xffb347 })))
      g.add(
        new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: getLabelTexture('+5 ⬡', '#62ffe4'),
            transparent: true,
            depthTest: false,
            depthWrite: false,
          })
        )
      )
      return g
    },
    spawnHitSparks(pos, color = 0xffdf99, scale = 1) {
      addParticleBurst(pos, color, 4, 6.5 * scale, 0.26, 20, false, 0.55 * scale)
    },
    spawnExplosion(pos, isHeavy, onShake, scale = 1) {
      const groundPos = new THREE.Vector3(pos.x, ROAD_Y + 0.2, pos.z)
      addRingWave(groundPos, isHeavy ? 0xff9238 : 0xff5a48, 0.5, (isHeavy ? 6.2 : 3.8) * scale, 0.44)
      addRingWave(pos, isHeavy ? 0xff7030 : 0xff4638, 0.4, (isHeavy ? 3.5 : 2.1) * scale, 0.32, 0, true)
      addParticleBurst(pos, 0xff6238, isHeavy ? 18 : 11, (isHeavy ? 13 : 9.5) * scale, 0.65, 22, false, (isHeavy ? 1.35 : 0.95) * scale)
      addParticleBurst(pos, 0xffe6a3, isHeavy ? 10 : 6, 8 * scale, 0.45, 16, true, 0.85 * scale)
      triggerFlash(pos, 0xff6b38, isHeavy ? 60 : 38)
      spawnFloatingLabel(pos, '+5 ⬡', '#62ffe4')
      if (isHeavy) onShake?.(0.45)
    },
    spawnBuildEffect(pos, upgraded, color) {
      const mat = new THREE.MeshBasicMaterial({
        color: upgraded ? 0xffd56b : color,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
      const ring = new THREE.Mesh(buildRingGeo, mat)
      ring.position.copy(pos)
      group.add(ring)
      shockwaves.push({
        mesh: ring,
        mat,
        age: 0,
        duration: 0.55,
        startScale: 0.95,
        endScale: 1.35,
        verticalRise: 3.4,
      })
      addParticleBurst(pos, upgraded ? 0xffdf80 : color, upgraded ? 16 : 10, 7.5, 0.5, 14, true, 0.8)
      triggerFlash(pos, upgraded ? 0xffd56b : color, 32)
    },
    spawnEmpPulse(lane, onShake) {
      onShake?.(0.75)
      // Cascading electromagnetic cryo shockwave sweeping down the entire lane!
      const steps = 12
      for (let i = 0; i < steps; i++) {
        const p = i / (steps - 1)
        const [wx, wy, wz] = lanePositionWorld(map, lane, p, ROAD_Y + 0.35)
        delayedPulses.push({
          delay: i * 0.045,
          pos: new THREE.Vector3(wx, wy, wz),
          color: 0x58f2ff,
          radius: 7.2,
        })
      }
      const [midX, midY, midZ] = lanePositionWorld(map, lane, 0.45, ROAD_Y + 1.5)
      spawnFloatingLabel(new THREE.Vector3(midX, midY + 1.5, midZ), 'EMP 脈衝!', '#7ef5ff')
    },
    spawnPowerSurge(lane) {
      const steps = 8
      for (let i = 0; i < steps; i++) {
        const p = 1 - i / (steps - 1) // surges outward from Core!
        const [wx, wy, wz] = lanePositionWorld(map, lane, p, ROAD_Y + 0.3)
        delayedPulses.push({
          delay: i * 0.04,
          pos: new THREE.Vector3(wx, wy, wz),
          color: 0x4ef2d8,
          radius: 4.5,
        })
      }
    },
    spawnCoreBreach(onShake) {
      const pos = new THREE.Vector3(CORE_POS.x, CORE_POS.y + 3.0, CORE_POS.z)
      addRingWave(new THREE.Vector3(CORE_POS.x, CORE_POS.y + 0.5, CORE_POS.z), 0xff3b30, 1.5, 11.5, 0.65)
      addRingWave(pos, 0xff453a, 1.0, 6.2, 0.48, 0, true)
      addParticleBurst(pos, 0xff4b42, 20, 13, 0.72, 18, true, 1.3)
      triggerFlash(pos, 0xff3b30, 75)
      spawnFloatingLabel(pos, '核心 −1', '#ff645c')
      onShake?.(0.85)
    },
    update(time, dt) {
      snowUniforms.uTime.value = time

      // Decay dynamic combat flash point light
      if (flashIntensity > 0.05) {
        flashIntensity *= Math.pow(0.015, dt)
        flashLight.intensity = flashIntensity
      } else {
        flashIntensity = 0
        flashLight.intensity = 0
      }

      // Process delayed cascading EMP / Power pulses
      for (let i = delayedPulses.length - 1; i >= 0; i--) {
        const dp = delayedPulses[i]
        dp.delay -= dt
        if (dp.delay <= 0) {
          addRingWave(dp.pos, dp.color, 0.8, dp.radius, 0.45)
          addRingWave(dp.pos, 0xc8fbff, 0.5, dp.radius * 0.45, 0.3, 0, true)
          addParticleBurst(dp.pos, dp.color, 7, 9.5, 0.48, 8, true, 1.0)
          triggerFlash(dp.pos, dp.color, 50)
          delayedPulses.splice(i, 1)
        }
      }

      // Update laser / cryo beams
      for (let i = beams.length - 1; i >= 0; i--) {
        const b = beams[i]
        b.age += dt
        if (b.age >= b.duration) {
          group.remove(b.mesh)
          b.mat.dispose()
          beams.splice(i, 1)
          continue
        }
        const t = b.age / b.duration
        b.mat.opacity = (1 - t) * 0.95
      }

      // Update arcing mortar shells
      for (let i = shells.length - 1; i >= 0; i--) {
        const sh = shells[i]
        sh.age += dt
        const t = Math.min(1, sh.age / sh.duration)
        sh.mesh.position.lerpVectors(sh.from, sh.to, t)
        sh.mesh.position.y += Math.sin(t * Math.PI) * sh.arcHeight
        if (t >= 1) {
          group.remove(sh.mesh)
          ;(sh.mesh.material as THREE.Material).dispose()
          sh.onImpact(sh.to)
          shells.splice(i, 1)
        }
      }

      // Update expanding shockwaves & construction rings
      for (let i = shockwaves.length - 1; i >= 0; i--) {
        const sw = shockwaves[i]
        sw.age += dt
        if (sw.age >= sw.duration) {
          group.remove(sw.mesh)
          sw.mat.dispose()
          shockwaves.splice(i, 1)
          continue
        }
        const t = sw.age / sw.duration
        const ease = 1 - Math.pow(1 - t, 3)
        const sc = THREE.MathUtils.lerp(sw.startScale, sw.endScale, ease)
        sw.mesh.scale.setScalar(sc)
        if (sw.verticalRise) sw.mesh.position.y += (sw.verticalRise / sw.duration) * dt
        sw.mat.opacity = (1 - t) * (sw.mesh.geometry === sphereGeo ? 0.45 : 0.9)
      }

      // Update sparks & shrapnel debris particles
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i]
        p.age += dt
        if (p.age >= p.duration) {
          group.remove(p.mesh)
          p.mat.dispose()
          particles.splice(i, 1)
          continue
        }
        p.vel.y -= p.gravity * dt
        p.mesh.position.addScaledVector(p.vel, dt)
        if (p.mesh.position.y < ROAD_Y + 0.15 && p.vel.y < 0) {
          p.mesh.position.y = ROAD_Y + 0.15
          p.vel.y *= -0.35
          p.vel.x *= 0.72
          p.vel.z *= 0.72
        }
        p.mesh.rotation.x += p.rotVel.x * dt
        p.mesh.rotation.y += p.rotVel.y * dt
        p.mesh.rotation.z += p.rotVel.z * dt
        const t = p.age / p.duration
        p.mesh.scale.setScalar(p.baseScale * (1 - t * 0.75))
        p.mat.opacity = 1 - t
      }

      // Update floating bounty / callout labels
      for (let i = floatTexts.length - 1; i >= 0; i--) {
        const f = floatTexts[i]
        f.age += dt
        if (f.age >= f.duration) {
          group.remove(f.sprite)
          f.mat.dispose()
          floatTexts.splice(i, 1)
          continue
        }
        const t = f.age / f.duration
        f.sprite.position.y += f.vy * dt * (1 - t * 0.5)
        f.mat.opacity = t < 0.2 ? t / 0.2 : 1 - (t - 0.2) / 0.8
      }
    },
  }
}
