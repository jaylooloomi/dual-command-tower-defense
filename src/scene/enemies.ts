import * as THREE from 'three'
import { ROAD_Y, laneHeading, lanePositionWorld } from './coords'
import type { SceneMap } from './maps'
import type { ProceduralTextures } from './textures'

export interface EnemySnapshot {
  id: number
  lane: 'upper' | 'lower'
  p: number
  hp: number
  max: number
  slow: number
  heavy?: boolean
  boss?: boolean
}

interface EnemyEntity {
  id: number
  lane: 'upper' | 'lower'
  isHeavy: boolean
  isBoss: boolean
  beaconMat?: THREE.MeshBasicMaterial
  label?: THREE.Group
  bossName?: THREE.Mesh
  nameMat?: THREE.MeshBasicMaterial
  frostOwn?: THREE.Material
  frostEdges?: THREE.LineSegments
  root: THREE.Group
  bodyGroup: THREE.Group
  frostShell: THREE.Mesh
  coreMat: THREE.MeshStandardMaterial
  hullMat: THREE.MeshStandardMaterial
  hpBarBg: THREE.Mesh
  hpBarFill: THREE.Mesh
  hpFillMat: THREE.MeshBasicMaterial
  pSmooth: number
  pTarget: number
  slowed: boolean
  hp: number
  max: number
  yawSmooth: number
  hitFlash: number
  worldPos: THREE.Vector3
}

export interface EnemiesHandle {
  group: THREE.Group
  sync: (
    enemies: EnemySnapshot[],
    tick: number,
    callbacks: {
      onKill?: (pos: THREE.Vector3, isHeavy: boolean, isBoss: boolean) => void
      onBreach?: (pos: THREE.Vector3) => void
      onHit?: (pos: THREE.Vector3, isBoss: boolean) => void
    }
  ) => void
  update: (time: number, dt: number, camera: THREE.Camera, viewportPx: number) => void
  /** One unit of each armor class, with the frost shell shown, for shader warm-up. */
  warmup: () => THREE.Group
  getWorldPositions: () => Map<number, THREE.Vector3>
  clear: () => void
}

// The boss label is drawn in screen pixels: its size is set from the viewport each frame, so zoom does not change it.
const BOSS_LABEL_HEIGHT = 7.6
const BOSS_NAME_CENTER_PX = 18
const BOSS_BAR_HALF_PX = 33

export function createEnemiesSystem(textures: ProceduralTextures, map: SceneMap): EnemiesHandle {
  const group = new THREE.Group()
  const entities = new Map<number, EnemyEntity>()
  const worldPositions = new Map<number, THREE.Vector3>()

  const darkTrimMat = new THREE.MeshStandardMaterial({
    color: '#171f28',
    metalness: 0.8,
    roughness: 0.42,
  })
  const armorPlateMat = new THREE.MeshStandardMaterial({
    color: '#4c1e2a',
    map: textures.metalAlbedo,
    roughnessMap: textures.metalRoughness,
    metalness: 0.65,
    roughness: 0.36,
  })
  const frostMat = new THREE.MeshPhysicalMaterial({
    color: '#8ee5ff',
    emissive: '#47beff',
    emissiveIntensity: 1.35,
    roughness: 0.14,
    metalness: 0.08,
    transparent: true,
    opacity: 0.62,
  })
  const hpBgGeo = new THREE.PlaneGeometry(2.95, 0.42)
  const hpFillGeo = new THREE.PlaneGeometry(2.8, 0.28)
  const hpBgMat = new THREE.MeshBasicMaterial({ color: '#050d15', transparent: true, opacity: 0.92, depthTest: false })
  const eliteFrameMat = new THREE.MeshBasicMaterial({ color: '#ffbe55', transparent: true, opacity: 0.96, depthTest: false })
  // Boss label pieces, in pixels (the label group is scaled to pixels every frame)
  const bossNameGeo = new THREE.PlaneGeometry(70, 22)
  const bossBarBgGeo = new THREE.PlaneGeometry(72, 7)
  const bossBarFillGeo = new THREE.PlaneGeometry(2 * BOSS_BAR_HALF_PX, 4.5)
  const tmpWorld = new THREE.Vector3()
  let bossNameTex: THREE.CanvasTexture | null = null

  function getBossNameTexture(): THREE.CanvasTexture {
    if (bossNameTex) return bossNameTex
    const c = document.createElement('canvas')
    c.width = 292
    c.height = 92
    const ctx = c.getContext('2d')!
    // Dark plate behind the name, so it reads on snow, ice and the white hit flash
    ctx.fillStyle = 'rgba(4, 12, 20, 0.8)'
    ctx.fillRect(0, 0, 292, 92)
    ctx.font = '800 58px "Noto Sans TC", "JetBrains Mono", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#ffd27a'
    ctx.fillText('破冰重甲', 146, 47)
    bossNameTex = new THREE.CanvasTexture(c)
    bossNameTex.colorSpace = THREE.SRGBColorSpace
    return bossNameTex
  }

  // Geometry shared by every enemy. It must outlive any single enemy, so disposeEntity skips it.
  const sharedGeometries = new Set<THREE.BufferGeometry>([hpBgGeo, hpFillGeo, bossNameGeo, bossBarBgGeo, bossBarFillGeo])

  function disposeEntity(ent: EnemyEntity) {
    group.remove(ent.root)
    // Each enemy builds its own body geometry, so release it here or it stays in GPU memory after the enemy is gone.
    ent.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh
      if (mesh.isMesh && !sharedGeometries.has(mesh.geometry)) mesh.geometry.dispose()
    })
    ent.hullMat.dispose()
    ent.coreMat.dispose()
    ent.hpFillMat.dispose()
    ent.beaconMat?.dispose()
    ent.nameMat?.dispose()
    ent.frostOwn?.dispose()
    if (ent.frostEdges) {
      // Line geometry is not a mesh, so the traverse above does not release it
      ent.frostEdges.geometry.dispose()
      ;(ent.frostEdges.material as THREE.Material).dispose()
    }
  }

  function buildEnemyMesh(e: EnemySnapshot): EnemyEntity {
    // Armor class comes from the rules (heavy / boss), never from HP guesses.
    const isBoss = !!e.boss
    const isHeavy = !!e.heavy || isBoss
    let beaconMat: THREE.MeshBasicMaterial | undefined
    const root = new THREE.Group()
    const bodyGroup = new THREE.Group()
    bodyGroup.scale.setScalar(isBoss ? 1.26 * 1.35 : 1.26)
    root.add(bodyGroup)

    const hullMat = armorPlateMat.clone()
    hullMat.color.set(isBoss ? '#7d1b2c' : isHeavy ? '#922234' : '#b82c42')

    const coreMat = new THREE.MeshStandardMaterial({
      color: isHeavy ? '#ff9d3b' : '#ff564e',
      emissive: isHeavy ? '#ff5e1a' : '#ff3228',
      emissiveIntensity: 1.9,
      roughness: 0.2,
    })

    if (isBoss) {
      // === ICEBREAKER PLOW (boss) ===
      // Two-layer armor: dark skirt, then a lower and an upper plate stacked above it
      const skirt = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.5, 3.4), darkTrimMat)
      skirt.position.y = 0.36
      skirt.castShadow = true
      bodyGroup.add(skirt)

      const lowerPlate = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.42, 3.0), hullMat)
      lowerPlate.position.set(-0.05, 0.86, 0)
      lowerPlate.castShadow = true
      bodyGroup.add(lowerPlate)

      // A dark seam keeps the two plates distinct when both reflect the same hit.
      const seam = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.09, 2.76), darkTrimMat)
      seam.position.set(-0.2, 1.1, 0)
      bodyGroup.add(seam)

      const upperPlate = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.36, 2.5), hullMat)
      upperPlate.position.set(-0.2, 1.3, 0)
      upperPlate.castShadow = true
      bodyGroup.add(upperPlate)

      // Broad forward icebreaker shovel, tilted so its lower lip leads
      const shovel = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.2, 4.3), hullMat)
      shovel.position.set(2.1, 0.62, 0)
      shovel.rotation.z = 0.35
      shovel.castShadow = true
      bodyGroup.add(shovel)

      const cuttingLip = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.18, 4.4), darkTrimMat)
      cuttingLip.position.set(2.5, 0.14, 0)
      bodyGroup.add(cuttingLip)

      beaconMat = new THREE.MeshBasicMaterial({ color: '#ffb020', transparent: true, opacity: 1 })
      for (const side of [-1, 1]) {
        // Side shovel wings angled forward, with an amber warning beacon on each
        const wing = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.5, 0.42), hullMat)
        wing.position.set(1.4, 0.92, side * 2.22)
        wing.rotation.y = side * -0.4
        wing.castShadow = true
        bodyGroup.add(wing)

        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.2, 6, 4), beaconMat)
        beacon.position.set(1.4, 1.27, side * 2.22)
        bodyGroup.add(beacon)

        const tread = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.62, 0.5), darkTrimMat)
        tread.position.set(0, 0.36, side * 1.78)
        tread.castShadow = true
        bodyGroup.add(tread)

        // Rear exhaust stacks, taller than the heavy's shoulders
        const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.26, 1.1, 6), darkTrimMat)
        stack.position.set(-1.2, 1.85, side * 0.85)
        stack.castShadow = true
        bodyGroup.add(stack)
      }

      const crownCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.5, 0), coreMat)
      crownCore.position.set(-0.2, 1.9, 0)
      bodyGroup.add(crownCore)

      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 1.8), coreMat)
      visor.position.set(1.5, 1.06, 0)
      bodyGroup.add(visor)
    } else if (isHeavy) {
      // === HEAVY ARMORED SIEGE JUGGERNAUT ===
      const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.85, 1.05, 2.25), darkTrimMat)
      chassis.position.y = 0.78
      chassis.castShadow = true
      bodyGroup.add(chassis)

      const upperHull = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 1.55, 0.82, 6), hullMat)
      upperHull.position.set(-0.1, 1.5, 0)
      upperHull.castShadow = true
      bodyGroup.add(upperHull)

      // Sloped front siege ram shield
      const ram = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.25, 2.55), hullMat)
      ram.position.set(1.52, 0.96, 0)
      ram.rotation.z = -0.32
      ram.castShadow = true
      bodyGroup.add(ram)

      // Twin armored side tread pods
      for (const side of [-1, 1]) {
        const tread = new THREE.Mesh(new THREE.BoxGeometry(3.15, 0.72, 0.62), darkTrimMat)
        tread.position.set(0, 0.44, side * 1.28)
        tread.castShadow = true
        bodyGroup.add(tread)

        const shoulder = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.65, 0.68), hullMat)
        shoulder.position.set(-0.25, 1.48, side * 1.28)
        shoulder.castShadow = true
        bodyGroup.add(shoulder)

        const vent = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.22, 0.22), coreMat)
        vent.position.set(-0.25, 1.56, side * 1.62)
        bodyGroup.add(vent)
      }

      // Twin magma reactor cores on dorsal carapace
      const dorsalCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), coreMat)
      dorsalCore.position.set(-0.15, 2.08, 0)
      bodyGroup.add(dorsalCore)

      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 1.5), coreMat)
      visor.position.set(1.62, 1.26, 0)
      bodyGroup.add(visor)
    } else {
      // === ASSAULT HOVER-STRIKER DRONE ===
      const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.82, 1.28, 0.72, 6), hullMat)
      hull.position.y = 0.88
      hull.scale.set(1.28, 1, 0.96)
      hull.castShadow = true
      bodyGroup.add(hull)

      const nose = new THREE.Mesh(new THREE.ConeGeometry(0.72, 1.25, 4), darkTrimMat)
      nose.rotation.z = -Math.PI / 2
      nose.rotation.x = Math.PI / 4
      nose.position.set(1.18, 0.85, 0)
      nose.scale.set(0.6, 1, 0.95)
      nose.castShadow = true
      bodyGroup.add(nose)

      // Twin angular wing nacelles
      for (const side of [-1, 1]) {
        const wing = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.34, 0.56), darkTrimMat)
        wing.position.set(-0.15, 0.76, side * 1.05)
        wing.rotation.y = side * -0.18
        wing.castShadow = true
        bodyGroup.add(wing)

        const thruster = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 0.35), coreMat)
        thruster.position.set(-1.05, 0.76, side * 1.0)
        bodyGroup.add(thruster)
      }

      // Glowing crimson visor & core
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 0.96), coreMat)
      visor.position.set(0.92, 1.08, 0)
      bodyGroup.add(visor)

      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), coreMat)
      core.position.set(-0.18, 1.38, 0)
      bodyGroup.add(core)
    }

    // Translucent crystalline frost encasement when Cryo-Slowed. The boss gets its own, more transparent, material.
    const frostOwn = isBoss ? frostMat.clone() : undefined
    if (frostOwn) {
      // The boss shell is nearly clear and does not glow, so the armour under it stays visible
      frostOwn.opacity = 0.35
      frostOwn.depthWrite = false
      frostOwn.color.set(0x5089aa)
      ;(frostOwn as THREE.MeshPhysicalMaterial).emissiveIntensity = 0.08
    }
    const frostShell = new THREE.Mesh(
      new THREE.DodecahedronGeometry(isHeavy ? 1.85 : 1.35, 0),
      frostOwn ?? frostMat
    )
    frostShell.position.y = isHeavy ? 1.15 : 0.92
    frostShell.scale.set(1.15, 0.78, 1.0)
    frostShell.visible = false
    bodyGroup.add(frostShell)
    // The boss shell gets a thin ice outline, so it reads as ice rather than a solid block
    let frostEdges: THREE.LineSegments | undefined
    if (isBoss) {
      frostEdges = new THREE.LineSegments(
        new THREE.EdgesGeometry(frostShell.geometry),
        new THREE.LineBasicMaterial({ color: '#bff0ff', transparent: true, opacity: 0.75 })
      )
      frostShell.add(frostEdges)
    }

    // Crisp billboarded tactical health bar above unit. The boss uses a screen-sized label instead.
    // Transparent, so the renderOrder of the bar fill is respected and the dark bar behind does not cover it
    const hpFillMat = new THREE.MeshBasicMaterial({ color: '#ff524d', depthTest: false, transparent: isBoss })
    let label: THREE.Group | undefined
    let bossName: THREE.Mesh | undefined
    let nameMat: THREE.MeshBasicMaterial | undefined
    let hpBarBg: THREE.Mesh
    if (isBoss) {
      label = new THREE.Group()
      label.position.y = BOSS_LABEL_HEIGHT
      nameMat = new THREE.MeshBasicMaterial({ map: getBossNameTexture(), transparent: true, depthTest: false })
      const name = new THREE.Mesh(bossNameGeo, nameMat)
      name.position.y = BOSS_NAME_CENTER_PX
      name.renderOrder = 23
      label.add(name)
      bossName = name
      hpBarBg = new THREE.Mesh(bossBarBgGeo, hpBgMat)
      hpBarBg.renderOrder = 20
      label.add(hpBarBg)
      root.add(label)
    } else {
      hpBarBg = new THREE.Mesh(hpBgGeo, isHeavy ? eliteFrameMat : hpBgMat)
      hpBarBg.position.y = isHeavy ? 3.4 : 2.65
      hpBarBg.scale.set(isHeavy ? 1.32 : 1.0, isHeavy ? 1.25 : 1.0, 1)
      hpBarBg.renderOrder = 20
      if (isHeavy) {
        const innerDark = new THREE.Mesh(new THREE.PlaneGeometry(2.42, 0.26), hpBgMat)
        innerDark.position.z = 0.005
        innerDark.renderOrder = 21
        hpBarBg.add(innerDark)
      }
      root.add(hpBarBg)
    }

    const hpBarFill = new THREE.Mesh(isBoss ? bossBarFillGeo : hpFillGeo, hpFillMat)
    hpBarFill.position.z = 0.01
    hpBarFill.renderOrder = 22
    hpBarBg.add(hpBarFill)


    const [wx, wy, wz] = lanePositionWorld(map, e.lane, Math.max(0, e.p), ROAD_Y)
    const heading = laneHeading(map, e.lane, Math.max(0, e.p))
    root.position.set(wx, wy, wz)
    bodyGroup.rotation.y = -heading
    group.add(root)

    return {
      id: e.id,
      lane: e.lane,
      isHeavy,
      isBoss,
      beaconMat,
      label,
      bossName,
      nameMat,
      frostOwn,
      frostEdges,
      root,
      bodyGroup,
      frostShell,
      coreMat,
      hullMat,
      hpBarBg,
      hpBarFill,
      hpFillMat,
      pSmooth: Math.max(0, e.p),
      pTarget: Math.max(0, e.p),
      slowed: false,
      hp: e.hp,
      max: e.max,
      yawSmooth: -heading,
      hitFlash: 0,
      worldPos: new THREE.Vector3(wx, wy + 1.0, wz),
    }
  }

  return {
    group,
    warmup() {
      const g = new THREE.Group()
      const snaps: EnemySnapshot[] = [
        { id: -1, lane: 'lower', p: 0.5, hp: 1, max: 1, slow: 0 },
        { id: -2, lane: 'lower', p: 0.5, hp: 1, max: 1, slow: 0, heavy: true },
        { id: -3, lane: 'lower', p: 0.5, hp: 1, max: 1, slow: 0, heavy: true, boss: true },
      ]
      for (const snap of snaps) {
        const ent = buildEnemyMesh(snap)
        ent.frostShell.visible = true
        g.add(ent.root) // moves the unit out of the live group
      }
      return g
    },
    getWorldPositions() {
      return worldPositions
    },
    clear() {
      for (const ent of entities.values()) disposeEntity(ent)
      entities.clear()
      worldPositions.clear()
    },
    sync(enemies, tick, callbacks) {
      const seen = new Set<number>()

      for (const snap of enemies) {
        if (snap.p < 0) continue
        seen.add(snap.id)

        let ent = entities.get(snap.id)
        if (!ent) {
          ent = buildEnemyMesh(snap)
          entities.set(snap.id, ent)
        } else {
          if (snap.hp < ent.hp) {
            ent.hitFlash = 1.0
            callbacks.onHit?.(ent.worldPos.clone(), ent.isBoss)
          }
          ent.hp = snap.hp
          ent.max = snap.max
          ent.pTarget = snap.p
        }

        ent.slowed = snap.slow > tick
        ent.frostShell.visible = ent.slowed

        // Update health bar fill width & color
        const ratio = Math.max(0.001, Math.min(1, ent.hp / ent.max))
        // Heavy bars sit inside their gold frame: 85% wide, 90% tall. Regular bars are a little wider than before.
        const heavyBar = ent.isHeavy && !ent.isBoss
        ent.hpBarFill.scale.set(heavyBar ? ratio * 0.85 : ratio, heavyBar ? 0.9 : 1, 1)
        const halfWidth = ent.isBoss ? BOSS_BAR_HALF_PX : heavyBar ? 1.19 : 1.4
        ent.hpBarFill.position.x = -(1 - ratio) * halfWidth
        ent.hpFillMat.color.set(ent.slowed ? '#76d8ff' : ent.isHeavy ? '#ff8b3d' : '#ff4d48')
      }

      // Remove dead or core-breaching enemies and fire destruction/breach callbacks
      for (const [id, ent] of entities) {
        if (seen.has(id)) continue
        if (ent.pTarget >= 0.94) {
          callbacks.onBreach?.(ent.worldPos.clone())
        } else {
          callbacks.onKill?.(ent.worldPos.clone(), ent.isHeavy, ent.isBoss)
        }
        disposeEntity(ent)
        entities.delete(id)
        worldPositions.delete(id)
      }
    },
    update(time, dt, camera, viewportPx) {
      const fov = (camera as THREE.PerspectiveCamera).fov ?? 38
      const pixelsHeight = viewportPx > 0 ? viewportPx : 600
      // Phone-height canvas: the boss label is drawn smaller (name 12 px, bar 46 x 5 px)
      const small = viewportPx > 0 && viewportPx < 300
      const pxFactor = 2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2) / pixelsHeight
      for (const [id, ent] of entities) {
        // Predict smooth 60fps forward progress at authoritative speed, gently corrected to server pTarget
        const speedPerSec = (ent.slowed ? 0.48 : 1.0) / (ent.lane === 'lower' ? 275 : 385) * 20
        ent.pSmooth += speedPerSec * dt
        const err = ent.pTarget - ent.pSmooth
        if (Math.abs(err) > 0.08) {
          ent.pSmooth = ent.pTarget
        } else {
          ent.pSmooth += err * Math.min(1, dt * 11)
        }

        const clampedP = Math.max(0, Math.min(1, ent.pSmooth))
        const [wx, wy, wz] = lanePositionWorld(map, ent.lane, clampedP, ROAD_Y)
        const targetYaw = -laneHeading(map, ent.lane, clampedP)
        const yawDiff = Math.atan2(Math.sin(targetYaw - ent.yawSmooth), Math.cos(targetYaw - ent.yawSmooth))
        ent.yawSmooth += yawDiff * Math.min(1, dt * 14)

        // Subtle tactical hover bob & banking around turns
        const bob = ent.isHeavy ? Math.sin(time * 9 + id) * 0.04 : Math.sin(time * 6.5 + id * 1.7) * 0.12 + 0.1
        ent.root.position.set(wx, wy, wz)
        ent.bodyGroup.position.y = bob
        ent.bodyGroup.rotation.y = ent.yawSmooth
        ent.bodyGroup.rotation.x = THREE.MathUtils.clamp(yawDiff * 0.65, -0.22, 0.22)

        // Hit flash white-hot emissive pulse
        if (ent.hitFlash > 0.001) {
          ent.hitFlash = Math.max(0, ent.hitFlash - dt * 6.5)
          // The boss flash is kept to 30% so its shape stays visible when hit
          const flash = ent.isBoss ? 0.3 : 1
          ent.hullMat.emissive.setRGB(ent.hitFlash * 1.6 * flash, ent.hitFlash * 1.2 * flash, ent.hitFlash * 0.9 * flash)
          ent.hullMat.emissiveIntensity = 1.4
        } else if (ent.slowed) {
          ent.hullMat.emissive.set('#2278b8')
          // The boss keeps its body readable under the frost: a quarter of the usual glow
          ent.hullMat.emissiveIntensity = ent.isBoss ? 0.25 : 0.75
        } else {
          ent.hullMat.emissive.set('#000000')
          ent.hullMat.emissiveIntensity = 0
        }

        // Billboard HP bar cleanly toward camera
        // Boss: the label faces the camera and is scaled so one pixel stays one pixel on screen
        if (ent.label && ent.bossName) {
          ent.bossName.scale.setScalar(small ? 12 / 14 : 1)
          ent.bossName.position.y = small ? 16 : BOSS_NAME_CENTER_PX
          ent.hpBarBg.scale.set(small ? 46 / 72 : 1, small ? 5 / 7 : 1, 1)
          const distance = -camera.worldToLocal(ent.label.getWorldPosition(tmpWorld)).z
          ent.label.scale.setScalar(distance * pxFactor)
          ent.label.quaternion.copy(camera.quaternion)
        } else {
          ent.hpBarBg.quaternion.copy(camera.quaternion)
        }

        // Boss: blink its beacons
        if (ent.beaconMat) ent.beaconMat.opacity = 0.45 + 0.55 * Math.abs(Math.sin(time * 5 + id))

        ent.worldPos.set(wx, wy + (ent.isBoss ? 1.6 : ent.isHeavy ? 1.3 : 1.0), wz)
        worldPositions.set(id, ent.worldPos)
      }
    },
  }
}
