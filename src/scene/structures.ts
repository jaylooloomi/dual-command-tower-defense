import * as THREE from 'three'
import { guardrailPieces } from './railing'
import {
  CORE_CONDUIT_ROUTE,
  CORE_POS,
  CORE_Y,
  ENTRY_ROUTE,
  GATE_Y,
  HANGAR_DEFS,
  ICE_Y,
  JUNCTION_POS,
  ROAD_Y,
  toWorldX,
  toWorldZ,
} from './coords'
import type { SceneMap } from './maps'
import { createTextSprite, type ProceduralTextures } from './textures'

/** Rotation.y of the junction turntable that points an arrow along the first segment of a route. */
function turntableAngle(route: number[][]): number {
  const [[x0, y0], [x1, y1]] = route
  return Math.atan2(-(y1 - y0), x1 - x0)
}

export interface StructuresHandle {
  group: THREE.Group
  update: (
    time: number,
    dt: number,
    state: {
      hp: number
      power: 'upper' | 'lower' | null
      activeLane: 'upper' | 'lower' | null
      plannedLane: 'upper' | 'lower' | null
      upperReleased: boolean
      lowerReleased: boolean
      manual: boolean
      /** Reduced motion: freeze ambient animation (fans, pulses, spin). Gameplay state still updates. */
      calm?: boolean
    }
  ) => void
  triggerCoreDamage: () => void
}

interface LaneTelemetryUniforms {
  [uniform: string]: THREE.IUniform<number>
  uTime: { value: number }
  uReleased: { value: number }
  uPlanned: { value: number }
  uPowered: { value: number }
}

/**
 * Builds a smooth ribbon geometry along a 2D route polyline with distance-based UVs (v = distance in world units).
 */
function buildRouteRibbonGeometry(
  route2D: number[][],
  halfWidth: number,
  y: number
): THREE.BufferGeometry {
  const pts = route2D.map(([x, z]) => new THREE.Vector2(toWorldX(x), toWorldZ(z)))
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  let dist = 0
  const leftPts: THREE.Vector2[] = []
  const rightPts: THREE.Vector2[] = []
  const dists: number[] = []

  for (let i = 0; i < pts.length; i++) {
    if (i > 0) dist += pts[i].distanceTo(pts[i - 1])
    dists.push(dist)

    let dir: THREE.Vector2
    if (i === 0) {
      dir = pts[1].clone().sub(pts[0]).normalize()
    } else if (i === pts.length - 1) {
      dir = pts[i].clone().sub(pts[i - 1]).normalize()
    } else {
      const d1 = pts[i].clone().sub(pts[i - 1]).normalize()
      const d2 = pts[i + 1].clone().sub(pts[i]).normalize()
      dir = d1.add(d2).normalize()
      if (dir.lengthSq() < 0.001) dir = d1
    }
    const perp = new THREE.Vector2(-dir.y, dir.x)
    // Miter compensation so corners keep clean width
    let scale = 1
    if (i > 0 && i < pts.length - 1) {
      const d1 = pts[i].clone().sub(pts[i - 1]).normalize()
      const perp1 = new THREE.Vector2(-d1.y, d1.x)
      const dot = Math.max(0.55, Math.abs(perp.dot(perp1)))
      scale = Math.min(1.45, 1 / dot)
    }
    leftPts.push(pts[i].clone().addScaledVector(perp, halfWidth * scale))
    rightPts.push(pts[i].clone().addScaledVector(perp, -halfWidth * scale))
  }

  for (let i = 0; i < pts.length; i++) {
    positions.push(leftPts[i].x, y, leftPts[i].y)
    positions.push(rightPts[i].x, y, rightPts[i].y)
    normals.push(0, 1, 0, 0, 1, 0)
    uvs.push(0, dists[i] * 0.16, 1, dists[i] * 0.16)
    if (i < pts.length - 1) {
      const base = i * 2
      indices.push(base, base + 2, base + 1)
      indices.push(base + 1, base + 2, base + 3)
    }
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  return geo
}

function createRouteTelemetryMaterial(): {
  material: THREE.ShaderMaterial
  uniforms: LaneTelemetryUniforms
} {
  const uniforms: LaneTelemetryUniforms = {
    uTime: { value: 0 },
    uReleased: { value: 0 },
    uPlanned: { value: 0 },
    uPowered: { value: 0 },
  }
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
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
      uniform float uReleased;
      uniform float uPlanned;
      uniform float uPowered;
      varying vec2 vUv;

      void main() {
        float x = abs(vUv.x - 0.5) * 2.0; // 0 center, 1 edge
        vec3 col = vec3(0.0);
        float alpha = 0.0;

        // 1. Released active lane: blazing solid amber energy stream + fast forward chevrons
        if (uReleased > 0.01) {
          float centerBand = smoothstep(0.38, 0.1, x);
          float chevron = fract(vUv.y * 0.9 - uTime * 2.4 + x * 0.35);
          float pulse = smoothstep(0.18, 0.0, abs(chevron - 0.5));
          float rail = smoothstep(0.82, 0.93, x) * smoothstep(1.0, 0.95, x);
          vec3 amberCore = vec3(1.15, 0.68, 0.14);
          vec3 hotCore = vec3(1.45, 1.15, 0.58);
          col += mix(amberCore, hotCore, pulse * 0.65) * (centerBand * 0.38 + centerBand * pulse * 0.72 + rail * 0.48) * uReleased;
          alpha = max(alpha, (centerBand * 0.5 + rail * 0.38) * uReleased);
        }

        // 2. Planned lane: crisp amber dashed telemetry track
        if (uPlanned > 0.01) {
          float dash = step(0.36, fract(vUv.y * 1.15 - uTime * 1.1));
          float track = smoothstep(0.32, 0.14, x);
          float sideDash = smoothstep(0.72, 0.82, x) * smoothstep(0.94, 0.86, x) * dash;
          vec3 planCol = vec3(1.05, 0.68, 0.18);
          col += planCol * (track * dash * 0.62 + sideDash * 0.5) * uPlanned;
          alpha = max(alpha, (track * dash * 0.55 + sideDash * 0.45) * uPlanned);
        }

        // 3. Power Overdrive lane (+30% DMG): crisp high-voltage cyan edge conduits & plasma surges
        if (uPowered > 0.01) {
          float rail = smoothstep(0.78, 0.9, x) * smoothstep(1.0, 0.95, x);
          float surge = pow(0.5 + 0.5 * sin(vUv.y * 5.0 - uTime * 7.0), 3.0);
          float centerSpark = smoothstep(0.12, 0.0, x) * pow(0.5 + 0.5 * sin(vUv.y * 8.0 - uTime * 9.0), 4.0);
          vec3 cyanCol = vec3(0.22, 1.18, 1.02);
          col += cyanCol * (rail * (0.55 + 0.65 * surge) + centerSpark * 0.38) * uPowered;
          alpha = max(alpha, (rail * 0.72 + centerSpark * 0.3) * uPowered);
        }

        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.88));
      }
    `,
  })
  return { material, uniforms }
}

export function createStationStructures(
  textures: ProceduralTextures,
  sampleHeight: (wx: number, wz: number) => number,
  map: SceneMap
): StructuresHandle {
  const group = new THREE.Group()

  const steelMat = new THREE.MeshStandardMaterial({
    color: '#324858',
    map: textures.metalAlbedo,
    roughnessMap: textures.metalRoughness,
    bumpMap: textures.metalBump,
    bumpScale: 0.08,
    metalness: 0.72,
    roughness: 0.42,
  })
  const darkSteelMat = new THREE.MeshStandardMaterial({
    color: '#182632',
    metalness: 0.78,
    roughness: 0.48,
  })
  const titaniumMat = new THREE.MeshStandardMaterial({
    color: '#88abc0',
    metalness: 0.68,
    roughness: 0.32,
  })
  const roadMat = new THREE.MeshStandardMaterial({
    map: textures.roadAlbedo,
    bumpMap: textures.roadBump,
    bumpScale: 0.1,
    metalness: 0.55,
    roughness: 0.52,
  })
  const hazardMat = new THREE.MeshStandardMaterial({
    map: textures.hazardStripe,
    roughness: 0.55,
    metalness: 0.25,
  })
  const cyanEmissive = new THREE.MeshStandardMaterial({
    color: '#4ef2d8',
    emissive: '#34d8be',
    emissiveIntensity: 1.25,
    roughness: 0.25,
    metalness: 0.2,
  })
  const amberEmissive = new THREE.MeshStandardMaterial({
    color: '#ffbe55',
    emissive: '#f59224',
    emissiveIntensity: 1.35,
    roughness: 0.25,
    metalness: 0.2,
  })
  const redEmissive = new THREE.MeshStandardMaterial({
    color: '#ff5d55',
    emissive: '#ff3630',
    emissiveIntensity: 1.85,
    roughness: 0.25,
    metalness: 0.2,
  })

  // --- 1. ELEVATED ARMORED VIADUCTS (Entry, Upper, Lower, Core Conduit) ---
  function buildViaduct(route2D: number[][], width = 4.6, withPiers = true) {
    const roadGroup = new THREE.Group()
    const pts = route2D.map(([x, z]) => new THREE.Vector2(toWorldX(x), toWorldZ(z)))

    // Top deck ribbon
    const deckGeo = buildRouteRibbonGeometry(route2D, width * 0.5, ROAD_Y)
    const deck = new THREE.Mesh(deckGeo, roadMat)
    deck.receiveShadow = true
    deck.castShadow = true
    roadGroup.add(deck)

    // Structural armored segments: girders, side guardrails, guide lamps, and deep bridge piers
    const pierGeo = new THREE.BoxGeometry(1.3, 1, 1.3)
    const lampGeo = new THREE.BoxGeometry(0.45, 0.14, 0.14)

    // Armored left & right guardrails, mitred where the route turns sharply
    for (const r of guardrailPieces(
      pts.map((p) => [p.x, p.y] as [number, number]),
      width
    )) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(r.length, 0.42, 0.34), steelMat)
      rail.position.set(r.cx, ROAD_Y + 0.12, r.cz)
      rail.rotation.y = -r.angle
      rail.castShadow = true
      rail.receiveShadow = true
      roadGroup.add(rail)
    }

    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]
      const b = pts[i]
      const dx = b.x - a.x
      const dz = b.y - a.y
      const len = Math.hypot(dx, dz)
      const angle = Math.atan2(dz, dx)
      const mx = (a.x + b.x) * 0.5
      const mz = (a.y + b.y) * 0.5

      // Solid structural under-deck box
      const girder = new THREE.Mesh(new THREE.BoxGeometry(len + 0.8, 0.65, width + 0.35), darkSteelMat)
      girder.position.set(mx, ROAD_Y - 0.36, mz)
      girder.rotation.y = -angle
      girder.castShadow = true
      girder.receiveShadow = true
      roadGroup.add(girder)

      // Bridge piers & side safety lamps spaced along each span
      const pierCount = Math.max(1, Math.round(len / 9.5))
      for (let j = 0; j < pierCount; j++) {
        const f = (j + 0.5) / pierCount
        const px = a.x + dx * f
        const pz = a.y + dz * f

        if (withPiers) {
          const groundY = Math.min(sampleHeight(px, pz), ICE_Y)
          const pierH = ROAD_Y - 0.55 - (groundY - 0.8)
          if (pierH > 0.6) {
            for (const side of [-1, 1]) {
              const ox = -Math.sin(angle) * side * (width * 0.38)
              const oz = Math.cos(angle) * side * (width * 0.38)
              const pier = new THREE.Mesh(pierGeo, darkSteelMat)
              pier.scale.set(1, pierH, 1)
              pier.position.set(px + ox, groundY - 0.8 + pierH * 0.5, pz + oz)
              pier.rotation.y = -angle
              pier.castShadow = true
              pier.receiveShadow = true
              roadGroup.add(pier)

              // Pier concrete collar near road underside
              const cap = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.45, 1.65), titaniumMat)
              cap.position.set(px + ox, ROAD_Y - 0.72, pz + oz)
              cap.rotation.y = -angle
              roadGroup.add(cap)
            }
          }
        }

        // Illuminated frost-blue bridge edge marker lights
        for (const side of [-1, 1]) {
          const ox = -Math.sin(angle) * side * (width * 0.5 + 0.28)
          const oz = Math.cos(angle) * side * (width * 0.5 + 0.28)
          const lamp = new THREE.Mesh(lampGeo, cyanEmissive)
          lamp.position.set(px + ox, ROAD_Y + 0.34, pz + oz)
          lamp.rotation.y = -angle
          roadGroup.add(lamp)
        }
      }
    }

    // Corner joint octagonal caps so bends look engineered and seamless
    for (let i = 1; i < pts.length - 1; i++) {
      const joint = new THREE.Mesh(new THREE.CylinderGeometry(width * 0.56, width * 0.62, 0.72, 8), darkSteelMat)
      joint.position.set(pts[i].x, ROAD_Y - 0.34, pts[i].y)
      joint.castShadow = true
      roadGroup.add(joint)
    }

    return roadGroup
  }

  group.add(buildViaduct(ENTRY_ROUTE, 4.8, true))
  group.add(buildViaduct(map.routes.upper, 4.4, true))
  group.add(buildViaduct(map.routes.lower, 4.5, true))
  group.add(buildViaduct(CORE_CONDUIT_ROUTE, 6.2, false))

  // Animated GLSL Telemetry Energy Ribbons on Upper & Lower Routes
  const upperTel = createRouteTelemetryMaterial()
  const lowerTel = createRouteTelemetryMaterial()
  const upperRibbon = new THREE.Mesh(buildRouteRibbonGeometry(map.routes.upper, 2.05, ROAD_Y + 0.045), upperTel.material)
  const lowerRibbon = new THREE.Mesh(buildRouteRibbonGeometry(map.routes.lower, 2.1, ROAD_Y + 0.045), lowerTel.material)
  group.add(upperRibbon, lowerRibbon)

  // --- 2. HOSTILE ENTRY BREACH PORTAL (West Edge) ---
  const entryGroup = new THREE.Group()
  entryGroup.position.set(toWorldX(16), ROAD_Y, toWorldZ(330))
  const archLeft = new THREE.Mesh(new THREE.BoxGeometry(4.2, 5.2, 1.5), steelMat)
  archLeft.position.set(0, 2.4, -3.4)
  archLeft.castShadow = true
  const archRight = archLeft.clone()
  archRight.position.z = 3.4
  const archTop = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.6, 8.6), darkSteelMat)
  archTop.position.set(0, 5.2, 0)
  archTop.castShadow = true
  const archHazard = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.85, 7.6), hazardMat)
  archHazard.position.set(2.2, 4.7, 0)
  entryGroup.add(archLeft, archRight, archTop, archHazard)

  // Glowing red directional breach chevrons on entry deck
  const entryChevrons: THREE.Mesh[] = []
  for (let i = 0; i < 4; i++) {
    const ch = new THREE.Mesh(new THREE.ConeGeometry(0.65, 1.4, 3), redEmissive.clone())
    ch.rotation.z = -Math.PI / 2
    ch.scale.set(1, 1, 0.25)
    ch.position.set(2.4 + i * 3.4, 0.08, 0)
    entryGroup.add(ch)
    entryChevrons.push(ch)
  }
  const entryLight = new THREE.PointLight('#ff4338', 12, 18, 1.6)
  entryLight.position.set(2.5, 4.2, 0)
  entryGroup.add(entryLight)
  group.add(entryGroup)

  // --- 3. JUNCTION DIVERSION GATE ("岔口閘門" at 198, 330) ---
  const gateGroup = new THREE.Group()
  gateGroup.position.set(JUNCTION_POS.x, GATE_Y, JUNCTION_POS.z)

  // Heavy octagonal foundation pier down to bedrock
  const gateBase = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 5.5, 6.2, 8), darkSteelMat)
  gateBase.position.y = -3.1
  gateBase.castShadow = true
  gateBase.receiveShadow = true
  gateGroup.add(gateBase)

  const gateDeck = new THREE.Mesh(new THREE.CylinderGeometry(4.3, 4.5, 0.55, 8), steelMat)
  gateDeck.position.y = -0.1
  gateDeck.receiveShadow = true
  gateGroup.add(gateDeck)

  const gateStatusRingMat = new THREE.MeshStandardMaterial({
    color: '#ffbe55',
    emissive: '#ff9d2e',
    emissiveIntensity: 2.2,
    roughness: 0.25,
  })
  const gateStatusRing = new THREE.Mesh(new THREE.TorusGeometry(4.0, 0.16, 10, 8), gateStatusRingMat)
  gateStatusRing.rotation.x = Math.PI / 2
  gateStatusRing.rotation.z = Math.PI / 8
  gateStatusRing.position.y = 0.22
  gateGroup.add(gateStatusRing)

  // Rotating mechanical diverter turntable
  const gateTurntable = new THREE.Group()
  gateTurntable.position.y = 0.26
  const innerDisc = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.4, 0.26, 8), darkSteelMat)
  gateTurntable.add(innerDisc)

  // Two glowing industrial directional arrows pointing along +X
  for (const offset of [-0.95, 0.85]) {
    const arrowShape = new THREE.Shape()
    arrowShape.moveTo(-0.7, -1.25)
    arrowShape.lineTo(0.0, -1.25)
    arrowShape.lineTo(1.1, 0)
    arrowShape.lineTo(0.0, 1.25)
    arrowShape.lineTo(-0.7, 1.25)
    arrowShape.lineTo(0.35, 0)
    arrowShape.closePath()
    const arrowGeo = new THREE.ExtrudeGeometry(arrowShape, { depth: 0.24, bevelEnabled: false })
    arrowGeo.rotateX(Math.PI / 2)
    const arrowMesh = new THREE.Mesh(arrowGeo, gateStatusRingMat)
    arrowMesh.position.set(offset, 0.32, 0)
    gateTurntable.add(arrowMesh)
  }

  // Hydraulic blast shield bumpers on side of turntable
  for (const side of [-1, 1]) {
    const bumper = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.65, 0.42), hazardMat)
    bumper.position.set(-0.2, 0.38, side * 2.7)
    bumper.castShadow = true
    gateTurntable.add(bumper)
  }
  gateGroup.add(gateTurntable)

  const gateLight = new THREE.PointLight('#ffaa38', 16, 22, 1.6)
  gateLight.position.set(0, 3.6, 0)
  gateGroup.add(gateLight)
  group.add(gateGroup)

  // --- 4. POLAR RELAY CORE FORTRESS ("極地核心" at 897, 330) ---
  const coreGroup = new THREE.Group()
  coreGroup.position.set(CORE_POS.x, CORE_Y, CORE_POS.z)

  // Massive octagonal bunker foundation
  const corePlinth = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 8.4, 5.5, 8), darkSteelMat)
  corePlinth.position.y = -2.75
  corePlinth.castShadow = true
  corePlinth.receiveShadow = true
  coreGroup.add(corePlinth)

  const coreArmorRing = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 7.0, 0.9, 8), steelMat)
  coreArmorRing.position.y = 0.2
  coreArmorRing.castShadow = true
  coreArmorRing.receiveShadow = true
  coreGroup.add(coreArmorRing)

  const coreInnerWell = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 4.9, 0.7, 8), darkSteelMat)
  coreInnerWell.position.y = 0.55
  coreGroup.add(coreInnerWell)

  // 4 Corner Armored Cooling Bastions with glowing exhaust fins
  const coolingFans: THREE.Mesh[] = []
  for (const sx of [-4.6, 4.6]) {
    for (const sz of [-4.2, 4.2]) {
      const bastion = new THREE.Mesh(new THREE.BoxGeometry(3.4, 3.2, 3.8), steelMat)
      bastion.position.set(sx, 1.4, sz)
      bastion.castShadow = true
      bastion.receiveShadow = true
      coreGroup.add(bastion)

      const cap = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.35, 3.4), titaniumMat)
      cap.position.set(sx, 3.1, sz)
      coreGroup.add(cap)

      // Radiator fan housing
      const fanRing = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 0.3, 12), darkSteelMat)
      fanRing.position.set(sx, 3.32, sz)
      coreGroup.add(fanRing)

      const fanBlade = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.08, 0.28), titaniumMat)
      const fanBlade2 = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 1.6), titaniumMat)
      fanBlade.add(fanBlade2)
      fanBlade.position.set(sx, 3.42, sz)
      coreGroup.add(fanBlade)
      coolingFans.push(fanBlade)

      // Vertical coolant glow strip
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.2, 0.22), cyanEmissive)
      strip.position.set(sx - Math.sign(sx) * 1.65, 1.5, sz - Math.sign(sz) * 1.85)
      coreGroup.add(strip)
    }
  }

  // Spinning Gyroscopic Reactor Containment Rings + Plasma Core Sphere
  const coreReactorUniforms = {
    uTime: { value: 0 },
    uHealth: { value: 1.0 },
    uHitFlash: { value: 0.0 },
  }
  const coreSphereMat = new THREE.ShaderMaterial({
    uniforms: coreReactorUniforms,
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vPos;
      void main() {
        vPos = position;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uHealth;
      uniform float uHitFlash;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vPos;
      void main() {
        float fresnel = pow(1.0 - max(0.0, dot(vNormal, vViewDir)), 2.2);
        float bands = 0.5 + 0.5 * sin(vPos.y * 6.0 - uTime * 4.5 + sin(vPos.x * 4.0 + uTime * 2.0));
        vec3 healthy = vec3(0.18, 1.15, 1.05);
        vec3 warned = vec3(1.35, 0.72, 0.16);
        vec3 critical = vec3(1.55, 0.22, 0.18);
        vec3 baseCol = uHealth > 0.45
          ? mix(warned, healthy, (uHealth - 0.45) / 0.55)
          : mix(critical, warned, uHealth / 0.45);
        vec3 col = baseCol * (0.55 + 0.45 * bands + fresnel * 0.95);
        col = mix(col, vec3(2.0, 0.35, 0.28), uHitFlash);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  })
  const coreSphere = new THREE.Mesh(new THREE.IcosahedronGeometry(2.15, 3), coreSphereMat)
  coreSphere.position.y = 3.6
  coreGroup.add(coreSphere)

  const gyroOuter = new THREE.Mesh(new THREE.TorusGeometry(3.45, 0.22, 12, 32), titaniumMat)
  gyroOuter.position.y = 3.6
  gyroOuter.castShadow = true
  coreGroup.add(gyroOuter)

  const gyroInner = new THREE.Mesh(new THREE.TorusGeometry(2.8, 0.16, 10, 28), cyanEmissive)
  gyroInner.position.y = 3.6
  coreGroup.add(gyroInner)

  const coreBaseRing = new THREE.Mesh(new THREE.TorusGeometry(4.45, 0.14, 10, 8), cyanEmissive)
  coreBaseRing.rotation.x = Math.PI / 2
  coreBaseRing.rotation.z = Math.PI / 8
  coreBaseRing.position.y = 0.95
  coreGroup.add(coreBaseRing)

  const coreLight = new THREE.PointLight('#4ef2d8', 36, 36, 1.5)
  coreLight.position.set(0, 5.2, 0)
  coreGroup.add(coreLight)

  // East power conduit cables feeding from Core to Station perimeter
  for (const sz of [-2.2, 2.2]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 14, 8), titaniumMat)
    pipe.rotation.z = Math.PI / 2
    pipe.position.set(9.5, 0.5, sz)
    coreGroup.add(pipe)
    const pipeGlow = new THREE.Mesh(new THREE.BoxGeometry(13.5, 0.14, 0.14), cyanEmissive)
    pipeGlow.position.set(9.5, 0.84, sz)
    coreGroup.add(pipeGlow)
  }

  // Diegetic holographic Core label hovering cleanly above
  const coreSprite = createTextSprite(map.id === 'ridge' ? '裂谷核心' : '極地核心', 'RELAY CORE', '#58ffda', 7.8, 2.9)
  coreSprite.position.set(0, 8.6, 0)
  coreGroup.add(coreSprite)
  group.add(coreGroup)

  // --- 5. INDUSTRIAL SERVICE HANGARS, RADAR DISH & FLOODLIGHTS ---
  const hangarMat = new THREE.MeshStandardMaterial({
    map: textures.panelAlbedo,
    bumpMap: textures.panelBump,
    bumpScale: 0.12,
    metalness: 0.55,
    roughness: 0.48,
  })
  const warmWindowMat = new THREE.MeshStandardMaterial({
    color: '#ffca72',
    emissive: '#ff9d3b',
    emissiveIntensity: 1.9,
    roughness: 0.25,
  })

  const hangarFans: THREE.Object3D[] = []
  let radarDish: THREE.Object3D | null = null

  HANGAR_DEFS.forEach((hDef, idx) => {
    const hg = new THREE.Group()
    const baseY = sampleHeight(hDef.x, hDef.z)
    hg.position.set(hDef.x, Math.max(baseY, 0.55), hDef.z)
    hg.rotation.y = hDef.rot
    hg.scale.setScalar(hDef.scale)

    // Concrete/steel footing descending into terrain
    const footing = new THREE.Mesh(new THREE.BoxGeometry(9.6, 4.0, 5.4), darkSteelMat)
    footing.position.y = -1.9
    footing.castShadow = true
    footing.receiveShadow = true
    hg.add(footing)

    // Main armored hangar shell
    const body = new THREE.Mesh(new THREE.BoxGeometry(9.0, 3.2, 4.8), hangarMat)
    body.position.y = 1.6
    body.castShadow = true
    body.receiveShadow = true
    hg.add(body)

    // Sloped arctic snow-shedding roof ridge
    const roof = new THREE.Mesh(new THREE.BoxGeometry(9.3, 0.55, 3.6), titaniumMat)
    roof.position.set(0, 3.35, -0.3)
    roof.rotation.x = -0.14
    roof.castShadow = true
    hg.add(roof)

    // Warm industrial doorway bay light
    const bayGlow = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.3, 0.18), warmWindowMat)
    bayGlow.position.set(-1.6, 0.9, 2.42)
    hg.add(bayGlow)

    // Roof exhaust fan
    const ventHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.05, 0.55, 10), darkSteelMat)
    ventHousing.position.set(2.1, 3.7, 0.2)
    hg.add(ventHousing)
    const fan = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.1, 0.26), titaniumMat)
    fan.add(new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.1, 1.4), titaniumMat))
    fan.position.set(2.1, 4.0, 0.2)
    hg.add(fan)
    hangarFans.push(fan)

    // Blinking amber beacon lamp on roof corner
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 8), amberEmissive)
    beacon.position.set(4.1, 3.9, -1.7)
    hg.add(beacon)

    // Add a warm atmospheric outpost floodlight on hero hangars (classic cold-blue vs warm-amber AAA lighting contrast!)
    if (idx === 0 || idx === 2) {
      const warmLight = new THREE.PointLight('#ff9f43', 18, 28, 1.6)
      warmLight.position.set(0, 4.8, 3.2)
      hg.add(warmLight)
    }

    // Add rotating polar radar dish on Northeast Hangar 0
    if (idx === 0) {
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.4, 2.6, 8), darkSteelMat)
      mast.position.set(-2.6, 4.6, -0.5)
      hg.add(mast)
      const dishPivot = new THREE.Group()
      dishPivot.position.set(-2.6, 6.0, -0.5)
      const dish = new THREE.Mesh(
        new THREE.SphereGeometry(1.75, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.42),
        titaniumMat
      )
      dish.rotation.x = Math.PI * 0.72
      dish.castShadow = true
      const feed = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.14, 1.3, 6), amberEmissive)
      feed.position.set(0, 0.4, 0.9)
      feed.rotation.x = Math.PI * 0.35
      dishPivot.add(dish, feed)
      hg.add(dishPivot)
      radarDish = dishPivot
    }

    group.add(hg)
  })

  // --- 6. DIEGETIC HOLOGRAPHIC ROUTE SIGNPOST PYLONS ("上路" / "下路") ---
  function addRoutePylon(x2d: number, y2d: number, title: string, sub: string, accent: string) {
    const wx = toWorldX(x2d)
    const wz = toWorldZ(y2d)
    const baseY = sampleHeight(wx, wz)
    const pylonGroup = new THREE.Group()
    pylonGroup.position.set(wx, Math.max(baseY, -1.0), wz)

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.32, 4.6, 6), steelMat)
    pole.position.y = 2.0
    pole.castShadow = true
    pylonGroup.add(pole)

    const emitter = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), cyanEmissive)
    emitter.position.y = 4.45
    pylonGroup.add(emitter)

    const label = createTextSprite(title, sub, accent, 7.6, 2.8)
    label.position.set(0, 6.3, 0)
    pylonGroup.add(label)
    group.add(pylonGroup)
  }

  for (const sign of map.signs) addRoutePylon(sign.x, sign.y, sign.title, sign.sub, sign.accent)

  // Track smoothed state for buttery animations
  const upperTurn = turntableAngle(map.routes.upper)
  const lowerTurn = turntableAngle(map.routes.lower)
  let currentGateAngle = lowerTurn
  let coreHitFlash = 0
  let smoothUpperRel = 0
  let smoothLowerRel = 0
  let smoothUpperPlan = 0
  let smoothLowerPlan = 0
  let smoothUpperPow = 0
  let smoothLowerPow = 0

  return {
    group,
    triggerCoreDamage() {
      coreHitFlash = 1.0
    },
    update(realTime, dt, state) {
      // Reduced motion: ambient clocks stop (aurora-like pulses, spin, radar) while telemetry still updates.
      const time = state.calm ? 0 : realTime
      // Smooth route telemetry transitions
      const lerpRate = Math.min(1, dt * 7.5)
      smoothUpperRel += ((state.upperReleased ? 1 : 0) - smoothUpperRel) * lerpRate
      smoothLowerRel += ((state.lowerReleased ? 1 : 0) - smoothLowerRel) * lerpRate
      smoothUpperPlan += ((state.plannedLane === 'upper' ? 1 : 0) - smoothUpperPlan) * lerpRate
      smoothLowerPlan += ((state.plannedLane === 'lower' ? 1 : 0) - smoothLowerPlan) * lerpRate
      smoothUpperPow += ((state.power === 'upper' ? 1 : 0) - smoothUpperPow) * lerpRate
      smoothLowerPow += ((state.power === 'lower' ? 1 : 0) - smoothLowerPow) * lerpRate

      upperTel.uniforms.uTime.value = time
      upperTel.uniforms.uReleased.value = smoothUpperRel
      upperTel.uniforms.uPlanned.value = smoothUpperPlan
      upperTel.uniforms.uPowered.value = smoothUpperPow

      lowerTel.uniforms.uTime.value = time
      lowerTel.uniforms.uReleased.value = smoothLowerRel
      lowerTel.uniforms.uPlanned.value = smoothLowerPlan
      lowerTel.uniforms.uPowered.value = smoothLowerPow

      // Junction turntable rotation (in XZ plane: +X=0, upper goes -Z (+PI/2), lower goes +X/+Z (-PI/4))
      const targetAngle =
        state.activeLane === 'upper'
          ? upperTurn
          : state.activeLane === 'lower'
          ? lowerTurn
          : 0
      const diff = Math.atan2(Math.sin(targetAngle - currentGateAngle), Math.cos(targetAngle - currentGateAngle))
      currentGateAngle += diff * Math.min(1, dt * 8.0)
      gateTurntable.rotation.y = currentGateAngle

      // Junction color reflects AI Squad Leader (amber) vs Manual Override (cyan)
      const targetGateHex = state.manual ? 0x4ef2d8 : 0xffb347
      gateStatusRingMat.color.lerp(new THREE.Color(targetGateHex), lerpRate)
      gateStatusRingMat.emissive.lerp(new THREE.Color(targetGateHex), lerpRate)
      gateLight.color.copy(gateStatusRingMat.color)
      gateLight.intensity = 14 + Math.sin(time * 4.2) * 3.5

      // Entry warning chevron pulse wave
      entryChevrons.forEach((ch, i) => {
        const wave = 0.45 + 0.55 * Math.sin(time * 6.5 - i * 0.9)
        const m = ch.material as THREE.MeshStandardMaterial
        m.emissiveIntensity = 0.8 + wave * 2.4
      })

      // Relay Core reactor animation & health color reaction
      const hpRatio = Math.max(0, Math.min(1, state.hp / 20))
      coreHitFlash = Math.max(0, coreHitFlash - dt * 3.2)
      coreReactorUniforms.uTime.value = time
      coreReactorUniforms.uHealth.value = hpRatio
      coreReactorUniforms.uHitFlash.value = coreHitFlash

      const spinSpeed = 0.75 + (1 - hpRatio) * 1.4
      gyroOuter.rotation.x = time * spinSpeed * 0.85
      gyroOuter.rotation.y = time * spinSpeed * 0.55
      gyroInner.rotation.y = -time * spinSpeed * 1.35
      gyroInner.rotation.z = time * spinSpeed * 0.9
      coreSphere.rotation.y = time * 0.6

      if (hpRatio > 0.45) {
        coreLight.color.set('#4ef2d8')
        coreLight.intensity = 32 + Math.sin(time * 3.2) * 5
      } else {
        coreLight.color.set('#ff4d45')
        coreLight.intensity = 28 + Math.sin(time * 12.0) * 14
      }
      if (coreHitFlash > 0.05) {
        coreLight.color.set('#ff362e')
        coreLight.intensity = 58
      }

      // Cooling fans & polar radar dish
      if (!state.calm) {
        for (const fan of coolingFans) fan.rotation.y += dt * 4.8
        for (const fan of hangarFans) fan.rotation.y += dt * 3.2
      }
      if (radarDish) radarDish.rotation.y = Math.sin(time * 0.65) * 1.45 - 0.6
    },
  }
}
