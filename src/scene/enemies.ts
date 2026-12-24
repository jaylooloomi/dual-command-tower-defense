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
}

interface EnemyEntity {
  id: number
  lane: 'upper' | 'lower'
  isHeavy: boolean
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
    wave: number,
    callbacks: {
      onKill?: (pos: THREE.Vector3, isHeavy: boolean) => void
      onBreach?: (pos: THREE.Vector3) => void
      onHit?: (pos: THREE.Vector3) => void
    }
  ) => void
  update: (time: number, dt: number, camera: THREE.Camera) => void
  getWorldPositions: () => Map<number, THREE.Vector3>
  clear: () => void
}

const WAVE_BASE_HP = [34, 85, 145, 215, 290]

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

  function buildEnemyMesh(e: EnemySnapshot, wave: number): EnemyEntity {
    const baseWaveHp = WAVE_BASE_HP[Math.max(0, Math.min(4, wave - 1))] || 145
    const isHeavy = e.max > baseWaveHp * 1.15
    const root = new THREE.Group()
    const bodyGroup = new THREE.Group()
    bodyGroup.scale.setScalar(1.26)
    root.add(bodyGroup)

    const hullMat = armorPlateMat.clone()
    hullMat.color.set(isHeavy ? '#922234' : '#b82c42')

    const coreMat = new THREE.MeshStandardMaterial({
      color: isHeavy ? '#ff9d3b' : '#ff564e',
      emissive: isHeavy ? '#ff5e1a' : '#ff3228',
      emissiveIntensity: 1.9,
      roughness: 0.2,
    })

    if (isHeavy) {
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

    // Translucent crystalline frost encasement when Cryo-Slowed
    const frostShell = new THREE.Mesh(
      new THREE.DodecahedronGeometry(isHeavy ? 1.85 : 1.35, 0),
      frostMat
    )
    frostShell.position.y = isHeavy ? 1.15 : 0.92
    frostShell.scale.set(1.15, 0.78, 1.0)
    frostShell.visible = false
    bodyGroup.add(frostShell)

    // Crisp billboarded tactical health bar above unit
    const hpBarBg = new THREE.Mesh(hpBgGeo, isHeavy ? eliteFrameMat : hpBgMat)
    hpBarBg.position.y = isHeavy ? 3.4 : 2.65
    hpBarBg.scale.set(isHeavy ? 1.32 : 1.0, isHeavy ? 1.25 : 1.0, 1)
    hpBarBg.renderOrder = 20

    if (isHeavy) {
      const innerDark = new THREE.Mesh(new THREE.PlaneGeometry(2.42, 0.26), hpBgMat)
      innerDark.position.z = 0.005
      innerDark.renderOrder = 21
      hpBarBg.add(innerDark)
    }

    const hpFillMat = new THREE.MeshBasicMaterial({ color: '#ff524d', depthTest: false })
    const hpBarFill = new THREE.Mesh(hpFillGeo, hpFillMat)
    hpBarFill.position.z = 0.01
    hpBarFill.renderOrder = 22
    hpBarBg.add(hpBarFill)
    root.add(hpBarBg)

    const [wx, wy, wz] = lanePositionWorld(map, e.lane, Math.max(0, e.p), ROAD_Y)
    const heading = laneHeading(map, e.lane, Math.max(0, e.p))
    root.position.set(wx, wy, wz)
    bodyGroup.rotation.y = -heading
    group.add(root)

    return {
      id: e.id,
      lane: e.lane,
      isHeavy,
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
    getWorldPositions() {
      return worldPositions
    },
    clear() {
      for (const ent of entities.values()) {
        group.remove(ent.root)
        ent.hullMat.dispose()
        ent.coreMat.dispose()
        ent.hpFillMat.dispose()
      }
      entities.clear()
      worldPositions.clear()
    },
    sync(enemies, tick, wave, callbacks) {
      const seen = new Set<number>()

      for (const snap of enemies) {
        if (snap.p < 0) continue
        seen.add(snap.id)

        let ent = entities.get(snap.id)
        if (!ent) {
          ent = buildEnemyMesh(snap, wave)
          entities.set(snap.id, ent)
        } else {
          if (snap.hp < ent.hp) {
            ent.hitFlash = 1.0
            callbacks.onHit?.(ent.worldPos.clone())
          }
          ent.hp = snap.hp
          ent.max = snap.max
          ent.pTarget = snap.p
        }

        ent.slowed = snap.slow > tick
        ent.frostShell.visible = ent.slowed

        // Update health bar fill width & color
        const ratio = Math.max(0.001, Math.min(1, ent.hp / ent.max))
        ent.hpBarFill.scale.x = ratio
        ent.hpBarFill.position.x = -(1 - ratio) * 1.19
        ent.hpFillMat.color.set(ent.slowed ? '#76d8ff' : ent.isHeavy ? '#ff8b3d' : '#ff4d48')
      }

      // Remove dead or core-breaching enemies and fire destruction/breach callbacks
      for (const [id, ent] of entities) {
        if (seen.has(id)) continue
        if (ent.pTarget >= 0.94) {
          callbacks.onBreach?.(ent.worldPos.clone())
        } else {
          callbacks.onKill?.(ent.worldPos.clone(), ent.isHeavy)
        }
        group.remove(ent.root)
        ent.hullMat.dispose()
        ent.coreMat.dispose()
        ent.hpFillMat.dispose()
        entities.delete(id)
        worldPositions.delete(id)
      }
    },
    update(time, dt, camera) {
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
          ent.hullMat.emissive.setRGB(ent.hitFlash * 1.6, ent.hitFlash * 1.2, ent.hitFlash * 0.9)
          ent.hullMat.emissiveIntensity = 1.4
        } else if (ent.slowed) {
          ent.hullMat.emissive.set('#2278b8')
          ent.hullMat.emissiveIntensity = 0.75
        } else {
          ent.hullMat.emissive.set('#000000')
          ent.hullMat.emissiveIntensity = 0
        }

        // Billboard HP bar cleanly toward camera
        ent.hpBarBg.quaternion.copy(camera.quaternion)

        ent.worldPos.set(wx, wy + (ent.isHeavy ? 1.3 : 1.0), wz)
        worldPositions.set(id, ent.worldPos)
      }
    },
  }
}
