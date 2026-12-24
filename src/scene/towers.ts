import * as THREE from 'three'
import { PAD_Y, ROAD_Y, WORLD_PADS, WORLD_SCALE } from './coords'
import type { ProceduralTextures } from './textures'

export type TowerType = 'gun' | 'slow' | 'blast'

export interface TowerSnapshot {
  slot: number
  type: TowerType
  level: number
  target: number
  shot: number
  hit?: { x: number; y: number }
}

export const TOWER_COLORS: Record<TowerType, number> = {
  gun: 0x4ef2d8,
  slow: 0x7fd4ff,
  blast: 0xff7b3a,
}

export const TOWER_RANGES: Record<TowerType, number> = {
  gun: 180 * WORLD_SCALE,
  slow: 165 * WORLD_SCALE,
  blast: 145 * WORLD_SCALE,
}

interface TowerRig {
  root: THREE.Group
  turretPivot: THREE.Group
  recoilGroup: THREE.Group
  spinGroup?: THREE.Group
  orbiterGroup?: THREE.Group
  type: TowerType
  level: number
  currentYaw: number
  recoil: number
  buildAnim: number
  muzzleLocal: THREE.Vector3
  lastShotTick: number
}

interface PadNode {
  index: number
  group: THREE.Group
  hitMesh: THREE.Mesh
  bezelMat: THREE.MeshStandardMaterial
  plusGroup: THREE.Group
  plusMat: THREE.MeshStandardMaterial
  tutorialBeam: THREE.Mesh
  overdriveRing: THREE.Mesh
  levelPips: THREE.Mesh[]
  rig: TowerRig | null
}

export interface TowersHandle {
  group: THREE.Group
  hitMeshes: THREE.Mesh[]
  sync: (
    towers: TowerSnapshot[],
    opts: {
      selected: number | null
      /** Keyboard range preview (Shift+digit): a pad to show without building. Outranks the mouse hover. */
      preview: number | null
      hovered: number | null
      buildType: TowerType
      tutorialHint: boolean
      powerLane: 'upper' | 'lower' | null
      playing: boolean
      enemyWorldPositions: Map<number, THREE.Vector3>
    },
    onTowerFire?: (info: {
      slot: number
      type: TowerType
      level: number
      from: THREE.Vector3
      to: THREE.Vector3
    }) => void,
    onTowerBuilt?: (info: { slot: number; type: TowerType; level: number; upgraded: boolean; pos: THREE.Vector3 }) => void
  ) => void
  /** `time` drives the pulses and bobbing; `calm` (reduced motion) stops the decorative spins but not the aiming or recoil. */
  update: (time: number, dt: number, calm?: boolean) => void
  /** One of every model that can appear later (3 types x 3 levels, ghosts, range ring), for shader warm-up. */
  warmup: () => THREE.Group
  getPadWorldPosition: (slot: number) => THREE.Vector3
}

// Each rig owns its geometry (materials are shared between towers, so they are left alone).
function disposeRig(rig: TowerRig) {
  rig.root.traverse((o) => {
    if (o instanceof THREE.Mesh) o.geometry.dispose()
  })
}

function createPadNumberTexture(num: number): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 128
  const ctx = c.getContext('2d')!
  ctx.clearRect(0, 0, 128, 128)
  ctx.strokeStyle = 'rgba(130, 215, 235, 0.45)'
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.arc(64, 64, 48, 0, Math.PI * 2)
  ctx.stroke()
  ctx.fillStyle = 'rgba(9, 24, 36, 0.78)'
  ctx.fill()
  ctx.font = '700 62px "JetBrains Mono", "Consolas", monospace'
  ctx.fillStyle = '#a8e8f8'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(String(num), 64, 68)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function createRangeRingMaterial(): {
  material: THREE.ShaderMaterial
  uniforms: { uTime: { value: number }; uColor: { value: THREE.Color }; uOpacity: { value: number } }
} {
  const uniforms = {
    uTime: { value: 0 },
    uColor: { value: new THREE.Color('#4ef2d8') },
    uOpacity: { value: 0 },
  }
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;
        float angle = atan(p.y, p.x);
        float outerRing = smoothstep(0.96, 0.988, r) * (1.0 - smoothstep(0.988, 1.0, r));
        float dashedInner = smoothstep(0.92, 0.93, r) * (1.0 - smoothstep(0.932, 0.942, r)) * step(0.0, sin(angle * 24.0 + uTime * 1.4));
        float fill = pow(r, 2.4) * 0.085;
        float sweep = smoothstep(0.45, 0.0, mod(angle + uTime * 2.0 + 3.14159, 6.28318)) * 0.14 * r;
        float a = (outerRing * 0.72 + dashedInner * 0.35 + fill + sweep) * uOpacity;
        gl_FragColor = vec4(uColor * (0.82 + outerRing * 0.35), a);
      }
    `,
  })
  return { material, uniforms }
}

export function createTowersSystem(textures: ProceduralTextures): TowersHandle {
  const group = new THREE.Group()
  const hitMeshes: THREE.Mesh[] = []

  // Shared high-craft PBR materials
  const baseSteel = new THREE.MeshStandardMaterial({
    color: '#385266',
    map: textures.metalAlbedo,
    roughnessMap: textures.metalRoughness,
    bumpMap: textures.metalBump,
    bumpScale: 0.08,
    metalness: 0.72,
    roughness: 0.34,
  })
  const darkHousing = new THREE.MeshStandardMaterial({
    color: '#152431',
    metalness: 0.8,
    roughness: 0.4,
  })
  const armorLight = new THREE.MeshStandardMaterial({
    color: '#bcd8e8',
    metalness: 0.62,
    roughness: 0.26,
  })
  const goldTrim = new THREE.MeshStandardMaterial({
    color: '#f2bf60',
    metalness: 0.84,
    roughness: 0.22,
  })
  const hazardMat = new THREE.MeshStandardMaterial({
    map: textures.hazardStripe,
    metalness: 0.3,
    roughness: 0.5,
  })

  function buildTowerMesh(type: TowerType, level: number, ghost = false): TowerRig {
    const root = new THREE.Group()
    const turretPivot = new THREE.Group()
    const recoilGroup = new THREE.Group()
    recoilGroup.name = 'tower-recoil'
    const accentHex = TOWER_COLORS[type]

    const matAccent = ghost
      ? new THREE.MeshBasicMaterial({ color: accentHex, transparent: true, opacity: 0.55, wireframe: false })
      : new THREE.MeshStandardMaterial({
          color: accentHex,
          emissive: accentHex,
          emissiveIntensity: 1.15 + level * 0.22,
          roughness: 0.22,
          metalness: 0.2,
        })

    const matBody = ghost
      ? new THREE.MeshBasicMaterial({ color: accentHex, transparent: true, opacity: 0.22, wireframe: true })
      : armorLight
    const matDark = ghost
      ? new THREE.MeshBasicMaterial({ color: accentHex, transparent: true, opacity: 0.25 })
      : darkHousing
    const matSteel = ghost
      ? new THREE.MeshBasicMaterial({ color: accentHex, transparent: true, opacity: 0.3 })
      : baseSteel
    const matGold = ghost ? matAccent : goldTrim

    // Heavy armored swivel collar shared by all turrets
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 2.25, 0.72, 8), matSteel)
    collar.position.y = 0.36
    if (!ghost) {
      collar.castShadow = true
      collar.receiveShadow = true
    }
    root.add(collar)

    turretPivot.position.y = 0.72
    root.add(turretPivot)
    turretPivot.add(recoilGroup)

    let spinGroup: THREE.Group | undefined
    let orbiterGroup: THREE.Group | undefined
    let muzzleLocal = new THREE.Vector3(3.4, 1.35, 0)

    if (type === 'gun') {
      // === VALKYRIE TWIN-RAIL AUTOCANNON ===
      // Sleek chamfered main turret breech
      const hull = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.35, 2.55), matBody)
      hull.position.set(-0.25, 0.85, 0)
      if (!ghost) { hull.castShadow = true; hull.receiveShadow = true }
      turretPivot.add(hull)

      const topCowl = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.48, 1.9), matDark)
      topCowl.position.set(-0.35, 1.68, 0)
      if (!ghost) topCowl.castShadow = true
      turretPivot.add(topCowl)

      // Glowing power spine on rear
      const spine = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.28, 0.55), matAccent)
      spine.position.set(-0.55, 1.95, 0)
      turretPivot.add(spine)

      // Twin high-velocity magnetic rail barrels (recoil along -X)
      const offsets = level >= 3 ? [-0.62, 0.62] : [-0.52, 0.52]
      for (const zOff of offsets) {
        const barrelLen = 3.4 + (level - 1) * 0.45
        const barrel = new THREE.Mesh(new THREE.BoxGeometry(barrelLen, 0.34, 0.36), matDark)
        barrel.position.set(1.4 + (level - 1) * 0.22, 0.95, zOff)
        if (!ghost) barrel.castShadow = true
        recoilGroup.add(barrel)

        // Glowing accelerator rail strip along barrel
        const rail = new THREE.Mesh(new THREE.BoxGeometry(barrelLen * 0.88, 0.14, 0.42), matAccent)
        rail.position.set(1.5 + (level - 1) * 0.22, 0.95, zOff)
        recoilGroup.add(rail)

        // Muzzle shroud
        const muzzle = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.48, 0.48), matSteel)
        muzzle.position.set(2.9 + (level - 1) * 0.42, 0.95, zOff)
        recoilGroup.add(muzzle)
      }

      // Level 2+: Flank capacitor armor pods & extended ammo drums
      if (level >= 2) {
        for (const side of [-1, 1]) {
          const pod = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.88, 0.65), matSteel)
          pod.position.set(-0.4, 0.88, side * 1.52)
          if (!ghost) pod.castShadow = true
          turretPivot.add(pod)
          const glow = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.2, 0.16), matAccent)
          glow.position.set(-0.4, 0.92, side * 1.86)
          turretPivot.add(glow)
        }
      }

      // Level 3: Dorsal Gauss overcharge barrels + commander gold armor trim + optical radar
      if (level >= 3) {
        for (const side of [-0.36, 0.36]) {
          const upperBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.17, 3.2, 8), matGold)
          upperBarrel.rotation.z = Math.PI / 2
          upperBarrel.position.set(1.45, 1.56, side)
          recoilGroup.add(upperBarrel)
        }
        const crest = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.26, 2.7), matGold)
        crest.position.set(-0.85, 1.58, 0)
        turretPivot.add(crest)
      }

      muzzleLocal = new THREE.Vector3(3.3 + (level - 1) * 0.45, 1.65, 0)
    } else if (type === 'slow') {
      // === BOREALIS CRYO-RESONATOR ===
      const baseRing = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 2.15, 0.55, 6), matDark)
      baseRing.position.y = 0.28
      if (!ghost) baseRing.castShadow = true
      turretPivot.add(baseRing)

      spinGroup = new THREE.Group()
      spinGroup.position.y = 1.45
      turretPivot.add(spinGroup)

      // Central levitating glowing cryo crystal
      const crystalMat = ghost
        ? matAccent
        : new THREE.MeshStandardMaterial({
            // Opaque on purpose: a transmissive material makes three.js render the
            // whole scene a second time every frame (see perf notes in PR 5).
            color: '#a8ecff',
            emissive: '#4ac8ff',
            emissiveIntensity: 1.7 + level * 0.3,
            roughness: 0.12,
            metalness: 0.1,
          })
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.88 + level * 0.14, 0), crystalMat)
      crystal.scale.set(0.85, 1.45, 0.85)
      spinGroup.add(crystal)

      // Radial cryo projector fins (3 at Lv1, 6 at Lv2+)
      const finCount = level === 1 ? 3 : 6
      for (let i = 0; i < finCount; i++) {
        const a = (i / finCount) * Math.PI * 2
        const fin = new THREE.Group()
        fin.rotation.y = a

        const arm = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.36, 0.32), matBody)
        arm.position.set(1.35, -0.35, 0)
        arm.rotation.z = 0.42
        if (!ghost) arm.castShadow = true
        fin.add(arm)

        const prong = new THREE.Mesh(new THREE.BoxGeometry(0.32, 1.35 + level * 0.2, 0.24), matSteel)
        prong.position.set(1.9, 0.25, 0)
        prong.rotation.z = -0.22
        fin.add(prong)

        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.65, 4), matAccent)
        tip.position.set(1.78, 1.05 + level * 0.12, 0)
        tip.rotation.z = 0.28
        fin.add(tip)

        spinGroup.add(fin)
      }

      // Level 2+: Counter-rotating cryo containment ring
      if (level >= 2) {
        orbiterGroup = new THREE.Group()
        orbiterGroup.position.y = 1.65
        const ring = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.1, 8, 24), matAccent)
        ring.rotation.x = Math.PI / 2 + 0.28
        orbiterGroup.add(ring)
        turretPivot.add(orbiterGroup)
      }

      // Level 3: Orbiting crystal shards + upper halo spire
      if (level >= 3 && orbiterGroup) {
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2
          const shard = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), matAccent)
          shard.position.set(Math.cos(a) * 2.15, 0.6, Math.sin(a) * 2.15)
          shard.scale.set(0.7, 1.6, 0.7)
          orbiterGroup.add(shard)
        }
        const crown = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.1, 8, 6), matGold)
        crown.rotation.x = Math.PI / 2
        crown.position.y = 1.3
        orbiterGroup.add(crown)
      }

      muzzleLocal = new THREE.Vector3(0, 2.35 + level * 0.15, 0)
    } else {
      // === TEMPEST THERMAL PLASMA MORTAR (BLAST) ===
      const carriage = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.45, 2.85), matSteel)
      carriage.position.set(-0.2, 0.8, 0)
      if (!ghost) { carriage.castShadow = true; carriage.receiveShadow = true }
      turretPivot.add(carriage)

      // Armored sloped front blast shield
      const shield = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.65, 2.95), ghost ? matBody : hazardMat)
      shield.position.set(1.15, 1.1, 0)
      shield.rotation.z = 0.28
      if (!ghost) shield.castShadow = true
      turretPivot.add(shield)

      // Heavy elevated plasma mortar cannon
      const mortarGroup = new THREE.Group()
      mortarGroup.position.set(0.25, 1.35, 0)
      mortarGroup.rotation.z = 0.24 // elevated siege angle!
      recoilGroup.add(mortarGroup)

      const tubeRadius = 0.62 + (level - 1) * 0.08
      const tubeLen = 3.1 + (level - 1) * 0.35
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(tubeRadius * 0.9, tubeRadius * 1.08, tubeLen, 10), matDark)
      tube.rotation.z = -Math.PI / 2
      tube.position.x = 1.1
      if (!ghost) tube.castShadow = true
      mortarGroup.add(tube)

      // Glowing thermal plasma accelerator rings around barrel
      for (let r = 0; r < 2 + level; r++) {
        const coil = new THREE.Mesh(new THREE.TorusGeometry(tubeRadius * 1.04, 0.1, 8, 14), matAccent)
        coil.rotation.y = Math.PI / 2
        coil.position.x = 0.15 + r * 0.58
        mortarGroup.add(coil)
      }

      // Glowing molten muzzle aperture
      const bore = new THREE.Mesh(new THREE.CylinderGeometry(tubeRadius * 0.68, tubeRadius * 0.68, 0.2, 10), matAccent)
      bore.rotation.z = -Math.PI / 2
      bore.position.x = 1.1 + tubeLen * 0.5
      mortarGroup.add(bore)

      // Rear molten plasma drum
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 2.1, 10), matBody)
      drum.rotation.x = Math.PI / 2
      drum.position.set(-1.35, 1.38, 0)
      if (!ghost) drum.castShadow = true
      turretPivot.add(drum)

      const drumCore = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 2.22, 10), matAccent)
      drumCore.rotation.x = Math.PI / 2
      drumCore.position.set(-1.35, 1.38, 0)
      turretPivot.add(drumCore)

      // Level 2+: Twin side stabilizer rockets / ammo silos
      if (level >= 2) {
        for (const side of [-1, 1]) {
          const silo = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 1.55, 8), matBody)
          silo.position.set(-0.6, 1.15, side * 1.72)
          if (!ghost) silo.castShadow = true
          turretPivot.add(silo)
          const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.22, 8), matAccent)
          cap.position.set(-0.6, 1.98, side * 1.72)
          turretPivot.add(cap)
        }
      }

      // Level 3: Heavy gilded heat-sink fins & twin recoil dampeners
      if (level >= 3) {
        for (const side of [-1, 1]) {
          const fin = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.28, 0.28), matGold)
          fin.position.set(0.8, 0.48, side * 0.78)
          mortarGroup.add(fin)
        }
      }

      muzzleLocal = new THREE.Vector3(2.9 + (level - 1) * 0.3, 2.65, 0)
    }

    return {
      root,
      turretPivot,
      recoilGroup,
      spinGroup,
      orbiterGroup,
      type,
      level,
      currentYaw: 0,
      recoil: 0,
      buildAnim: 0,
      muzzleLocal,
      lastShotTick: -100,
    }
  }

  // --- BUILD ALL 8 OCTAGONAL HYDRAULIC PAD BUNKERS ---
  const padNodes: PadNode[] = WORLD_PADS.map((pad) => {
    const pg = new THREE.Group()
    pg.position.set(pad.x, PAD_Y, pad.z)

    // Solid armored octagonal foundation plinth descending into snow rock
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(3.45, 4.15, 4.4, 8), darkHousing)
    plinth.position.y = -2.2
    plinth.castShadow = true
    plinth.receiveShadow = true
    pg.add(plinth)

    // Metallic pad deck plate
    const deck = new THREE.Mesh(new THREE.CylinderGeometry(3.25, 3.45, 0.42, 8), baseSteel)
    deck.position.y = -0.1
    deck.receiveShadow = true
    pg.add(deck)

    // Inner recessed socket well
    const well = new THREE.Mesh(new THREE.CylinderGeometry(2.55, 2.65, 0.16, 8), darkHousing)
    well.position.y = 0.08
    well.receiveShadow = true
    pg.add(well)

    // Glowing perimeter octagonal status ring
    const bezelMat = new THREE.MeshStandardMaterial({
      color: '#4ef2d8',
      emissive: '#4ef2d8',
      emissiveIntensity: 1.6,
      roughness: 0.25,
    })
    const bezel = new THREE.Mesh(new THREE.TorusGeometry(3.12, 0.11, 8, 8), bezelMat)
    bezel.rotation.x = Math.PI / 2
    bezel.rotation.z = Math.PI / 8
    bezel.position.y = 0.15
    pg.add(bezel)

    // Empty-state glowing holographic "+" emblem
    const plusGroup = new THREE.Group()
    plusGroup.position.y = 0.25
    const plusMat = new THREE.MeshStandardMaterial({
      color: '#58ffda',
      emissive: '#58ffda',
      emissiveIntensity: 2.2,
      roughness: 0.2,
    })
    const bar1 = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.12, 0.5), plusMat)
    const bar2 = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 2.4), plusMat)
    plusGroup.add(bar1, bar2)
    pg.add(plusGroup)

    // Pad hotkey badge (1-8) on southern apron
    const numMat = new THREE.MeshBasicMaterial({
      map: createPadNumberTexture(pad.index + 1),
      transparent: true,
      depthWrite: false,
    })
    const numPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.55, 1.55), numMat)
    numPlane.rotation.x = -Math.PI / 2
    numPlane.position.set(-2.55, 0.18, 2.55)
    pg.add(numPlane)

    // Upgrade level indicator pips (3 slots along front apron)
    const levelPips: THREE.Mesh[] = []
    for (let j = 0; j < 3; j++) {
      const pip = new THREE.Mesh(
        new THREE.BoxGeometry(0.72, 0.22, 0.34),
        new THREE.MeshStandardMaterial({
          color: '#4ef2d8',
          emissive: '#4ef2d8',
          emissiveIntensity: 2.0,
        })
      )
      pip.position.set((j - 1) * 0.95, 0.22, 2.95)
      pip.visible = false
      pg.add(pip)
      levelPips.push(pip)
    }

    // Golden tutorial guide light pillar (only visible for slot 0 during first-tower onboarding)
    const tutMat = new THREE.MeshBasicMaterial({
      color: '#ffdf78',
      transparent: true,
      opacity: 0.26,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    const tutorialBeam = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.1, 9.5, 8, 1, true), tutMat)
    tutorialBeam.position.y = 4.75
    tutorialBeam.visible = false
    pg.add(tutorialBeam)

    // Power Overdrive spinning energy ring (+30% DMG)
    const overdriveRing = new THREE.Mesh(
      new THREE.TorusGeometry(3.48, 0.12, 8, 24),
      new THREE.MeshBasicMaterial({
        color: '#4ef2d8',
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    )
    overdriveRing.rotation.x = Math.PI / 2
    overdriveRing.position.y = 0.65
    overdriveRing.visible = false
    pg.add(overdriveRing)

    // Invisible generous raycast target cylinder for crisp mouse/touch picking
    const hitMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(3.9, 3.9, 3.8, 8),
      new THREE.MeshBasicMaterial({ visible: false })
    )
    hitMesh.position.y = 1.6
    hitMesh.userData = { padIndex: pad.index }
    pg.add(hitMesh)
    hitMeshes.push(hitMesh)

    group.add(pg)

    return {
      index: pad.index,
      group: pg,
      hitMesh,
      bezelMat,
      plusGroup,
      plusMat,
      tutorialBeam,
      overdriveRing,
      levelPips,
      rig: null,
    }
  })

  // Shared 3D holographic range ring & ghost preview
  const rangeRing = createRangeRingMaterial()
  const rangeMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), rangeRing.material)
  rangeMesh.rotation.x = -Math.PI / 2
  rangeMesh.position.y = ROAD_Y + 0.16
  rangeMesh.visible = false
  group.add(rangeMesh)

  const ghostRigs: Record<TowerType, TowerRig> = {
    gun: buildTowerMesh('gun', 1, true),
    slow: buildTowerMesh('slow', 1, true),
    blast: buildTowerMesh('blast', 1, true),
  }
  const ghostContainer = new THREE.Group()
  ghostContainer.visible = false
  group.add(ghostContainer)
  let activeGhostType: TowerType | null = null

  // Track active animation targets
  const desiredYaws = new Float32Array(WORLD_PADS.length)
  WORLD_PADS.forEach((p, i) => {
    desiredYaws[i] = p.lane === 'lower' ? -Math.PI * 0.35 : Math.PI * 0.35
  })

  const _tmpWorld = new THREE.Vector3()
  const _tmpMuzzle = new THREE.Vector3()

  return {
    group,
    hitMeshes,
    warmup() {
      const g = new THREE.Group()
      const types: TowerType[] = ['gun', 'slow', 'blast']
      for (const type of types) {
        for (let level = 1; level <= 3; level++) g.add(buildTowerMesh(type, level, false).root)
        g.add(buildTowerMesh(type, 1, true).root)
      }
      const ring = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), rangeRing.material)
      ring.rotation.x = -Math.PI / 2
      g.add(ring)
      // Pad overlays start hidden, so the scene pass would skip them; they share the live materials.
      for (const node of padNodes) {
        g.add(new THREE.Mesh(node.tutorialBeam.geometry, node.tutorialBeam.material))
        g.add(new THREE.Mesh(node.overdriveRing.geometry, node.overdriveRing.material))
      }
      return g
    },
    getPadWorldPosition(slot: number) {
      const p = WORLD_PADS[slot]
      return new THREE.Vector3(p.x, PAD_Y, p.z)
    },
    sync(towers, opts, onTowerFire, onTowerBuilt) {
      const bySlot = new Map<number, TowerSnapshot>()
      for (const t of towers) bySlot.set(t.slot, t)

      for (const node of padNodes) {
        const snap = bySlot.get(node.index)
        const padInfo = WORLD_PADS[node.index]
        const isHint = node.index === 0 && opts.tutorialHint
        const isSel = opts.selected === node.index
        const isHov = opts.hovered === node.index

        // Rebuild or remove tower 3D model when built/upgraded/reset
        if (!snap) {
          if (node.rig) {
            node.group.remove(node.rig.root)
            disposeRig(node.rig)
            node.rig = null
          }
          node.plusGroup.visible = !(isHov && opts.playing)
          node.tutorialBeam.visible = isHint
          node.overdriveRing.visible = false
          for (const pip of node.levelPips) pip.visible = false

          const col = isHint ? 0xffdf78 : isHov ? TOWER_COLORS[opts.buildType] : 0x4ef2d8
          node.bezelMat.color.setHex(col)
          node.bezelMat.emissive.setHex(col)
          node.bezelMat.emissiveIntensity = isHint || isHov ? 1.85 : 0.92
          node.plusMat.color.setHex(col)
          node.plusMat.emissive.setHex(col)
          node.plusMat.emissiveIntensity = isHint || isHov ? 1.75 : 1.1
        } else {
          node.plusGroup.visible = false
          node.tutorialBeam.visible = false

          const needsBuild = !node.rig || node.rig.type !== snap.type || node.rig.level !== snap.level
          if (needsBuild) {
            const wasUpgrade = !!node.rig && node.rig.type === snap.type && snap.level > node.rig.level
            const prevYaw = node.rig ? node.rig.currentYaw : desiredYaws[node.index]
            const prevShot = node.rig ? node.rig.lastShotTick : snap.shot
            if (node.rig) {
              node.group.remove(node.rig.root)
              disposeRig(node.rig)
            }

            const rig = buildTowerMesh(snap.type, snap.level, false)
            rig.currentYaw = prevYaw
            rig.turretPivot.rotation.y = prevYaw
            rig.lastShotTick = prevShot
            rig.buildAnim = 1.0
            node.group.add(rig.root)
            node.rig = rig

            onTowerBuilt?.({
              slot: node.index,
              type: snap.type,
              level: snap.level,
              upgraded: wasUpgrade,
              pos: new THREE.Vector3(padInfo.x, PAD_Y + 0.5, padInfo.z),
            })
          }

          const accent = TOWER_COLORS[snap.type]
          node.bezelMat.color.setHex(isSel ? 0xeaffff : accent)
          node.bezelMat.emissive.setHex(accent)
          node.bezelMat.emissiveIntensity = isSel ? 1.95 : isHov ? 1.55 : 1.05
          node.overdriveRing.visible = opts.powerLane === padInfo.lane

          // Update upgrade level pips
          node.levelPips.forEach((pip, j) => {
            pip.visible = j < snap.level
            const m = pip.material as THREE.MeshStandardMaterial
            m.color.setHex(accent)
            m.emissive.setHex(accent)
          })

          // Compute aim target yaw and trigger firing VFX/recoil on new shot tick
          const rig = node.rig!
          let aimWorld: THREE.Vector3 | null = null
          if (snap.target >= 0 && opts.enemyWorldPositions.has(snap.target)) {
            aimWorld = opts.enemyWorldPositions.get(snap.target)!
          } else if (snap.hit) {
            aimWorld = _tmpWorld.set(
              (snap.hit.x - 500) * WORLD_SCALE,
              ROAD_Y + 0.9,
              (snap.hit.y - 320) * WORLD_SCALE
            )
          }

          if (aimWorld) {
            const dx = aimWorld.x - padInfo.x
            const dz = aimWorld.z - padInfo.z
            desiredYaws[node.index] = Math.atan2(-dz, dx)
          }

          if (snap.shot > rig.lastShotTick && snap.shot > 0) {
            rig.lastShotTick = snap.shot
            rig.recoil = 1.0
            const targetPos = aimWorld
              ? aimWorld.clone()
              : new THREE.Vector3(padInfo.x + Math.cos(rig.currentYaw) * 8, ROAD_Y + 0.8, padInfo.z - Math.sin(rig.currentYaw) * 8)

            // Snap turret toward target cleanly when firing
            rig.currentYaw = desiredYaws[node.index]
            rig.turretPivot.rotation.y = rig.currentYaw

            _tmpMuzzle.copy(rig.muzzleLocal)
            rig.turretPivot.updateMatrixWorld(true)
            rig.turretPivot.localToWorld(_tmpMuzzle)

            onTowerFire?.({
              slot: node.index,
              type: snap.type,
              level: snap.level,
              from: _tmpMuzzle.clone(),
              to: targetPos,
            })
          }
        }
      }

      // Range ring & holographic placement ghost preview. Priority: selected tower, keyboard preview, mouse hover.
      const focusSlot = opts.selected !== null ? opts.selected : opts.preview !== null ? opts.preview : opts.hovered
      if (focusSlot !== null && focusSlot >= 0 && focusSlot < WORLD_PADS.length) {
        const pad = WORLD_PADS[focusSlot]
        const existing = bySlot.get(focusSlot)
        const showType = existing ? existing.type : opts.buildType
        const radius = TOWER_RANGES[showType]
        rangeMesh.visible = true
        rangeMesh.position.set(pad.x, ROAD_Y + 0.14, pad.z)
        rangeMesh.scale.set(radius, radius, 1)
        rangeRing.uniforms.uColor.value.setHex(TOWER_COLORS[showType])
        rangeRing.uniforms.uOpacity.value = existing ? 0.92 : 0.72

        // Ghost preview only on empty hovered pad while playing
        if (!existing && opts.playing && (opts.preview === focusSlot || opts.hovered === focusSlot)) {
          ghostContainer.visible = true
          ghostContainer.position.set(pad.x, PAD_Y, pad.z)
          if (activeGhostType !== opts.buildType) {
            ghostContainer.clear()
            ghostContainer.add(ghostRigs[opts.buildType].root)
            activeGhostType = opts.buildType
          }
        } else {
          ghostContainer.visible = false
        }
      } else {
        rangeMesh.visible = false
        ghostContainer.visible = false
      }
    },
    update(time, dt, calm = false) {
      // Decorative spins accumulate; under reduced motion they stop. Aiming, recoil and build pop-in still use dt.
      const spinDt = calm ? 0 : dt
      rangeRing.uniforms.uTime.value = time
      if (ghostContainer.visible) {
        ghostContainer.rotation.y = Math.sin(time * 1.4) * 0.25
        ghostContainer.position.y = PAD_Y + 0.1 + Math.sin(time * 4.5) * 0.08
      }

      for (const node of padNodes) {
        if (node.plusGroup.visible) {
          node.plusGroup.position.y = 0.24 + Math.sin(time * 3.5 + node.index) * 0.08
          node.plusGroup.rotation.y = time * 0.55
        }
        if (node.tutorialBeam.visible) {
          const s = 1 + Math.sin(time * 5.2) * 0.08
          node.tutorialBeam.scale.set(s, 1, s)
          node.tutorialBeam.rotation.y = time * 0.8
        }
        if (node.overdriveRing.visible) {
          node.overdriveRing.rotation.z = time * 2.2
          node.overdriveRing.position.y = 0.55 + Math.sin(time * 5.5 + node.index) * 0.25
        }

        const rig = node.rig
        if (!rig) continue

        // Smooth turret yaw tracking
        const targetYaw = desiredYaws[node.index]
        const diff = Math.atan2(Math.sin(targetYaw - rig.currentYaw), Math.cos(targetYaw - rig.currentYaw))
        rig.currentYaw += diff * Math.min(1, dt * 13)
        rig.turretPivot.rotation.y = rig.currentYaw

        // Spring recoil decay
        if (rig.recoil > 0.001) {
          rig.recoil = Math.max(0, rig.recoil - dt * (rig.type === 'blast' ? 3.2 : 7.5))
          const kick = rig.type === 'blast' ? 0.72 : rig.type === 'gun' ? 0.42 : 0
          rig.recoilGroup.position.x = -rig.recoil * kick
        } else {
          rig.recoilGroup.position.x = 0
        }

        // Cryo emitter gyroscopic spin
        if (rig.spinGroup) {
          rig.spinGroup.rotation.y += spinDt * (1.8 + rig.recoil * 7.0)
          rig.spinGroup.position.y = 1.45 + Math.sin(time * 3.2 + node.index) * 0.1
        }
        if (rig.orbiterGroup) {
          rig.orbiterGroup.rotation.y -= spinDt * 2.4
        }

        // Hydraulic build/upgrade pop-in animation (commanding 1.22x silhouette scale)
        const baseScale = 1.22
        if (rig.buildAnim > 0.001) {
          rig.buildAnim = Math.max(0, rig.buildAnim - dt * 3.4)
          const t = 1 - rig.buildAnim
          const easeOutBack = 1 + 2.1 * Math.pow(t - 1, 3) + 1.1 * Math.pow(t - 1, 2)
          const sc = Math.max(0.15, easeOutBack) * baseScale
          rig.root.scale.set(sc, sc, sc)
        } else {
          rig.root.scale.set(baseScale, baseScale, baseScale)
        }
      }
    },
  }
}
