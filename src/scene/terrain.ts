import * as THREE from 'three'
import {
  CORE_POS,
  ENTRY_ROUTE,
  HANGAR_DEFS,
  ICE_Y,
  JUNCTION_POS,
  WORLD_PADS,
  toWorldX,
  toWorldZ,
} from './coords'
import type { SceneMap } from './maps'
import type { ProceduralTextures } from './textures'

export interface TerrainHandle {
  group: THREE.Group
  sampleHeight: (wx: number, wz: number) => number
  update: (time: number) => void
}

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax
  const dz = bz - az
  const lenSq = dx * dx + dz * dz
  if (lenSq < 1e-6) return Math.hypot(px - ax, pz - az)
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq))
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz))
}

function buildWorldSegments(map: SceneMap): Array<[number, number, number, number]> {
  const segs: Array<[number, number, number, number]> = []
  for (const route of [ENTRY_ROUTE, map.routes.upper, map.routes.lower]) {
    for (let i = 1; i < route.length; i++) {
      segs.push([
        toWorldX(route[i - 1][0]),
        toWorldZ(route[i - 1][1]),
        toWorldX(route[i][0]),
        toWorldZ(route[i][1]),
      ])
    }
  }
  return segs
}

function createNoise2D(seed = 820) {
  let s = seed | 0
  const rnd = () => {
    s = (Math.imul(1664525, s) + 1013904223) | 0
    return (s >>> 0) / 4294967296
  }
  const grid = Float32Array.from({ length: 65536 }, rnd)
  return function noise(x: number, y: number): number {
    const xi = Math.floor(x)
    const yi = Math.floor(y)
    const fx = x - xi
    const fy = y - yi
    const u = fx * fx * (3 - 2 * fx)
    const v = fy * fy * (3 - 2 * fy)
    const i00 = ((xi & 255) + 256 * (yi & 255)) & 65535
    const i10 = (((xi + 1) & 255) + 256 * (yi & 255)) & 65535
    const i01 = ((xi & 255) + 256 * ((yi + 1) & 255)) & 65535
    const i11 = (((xi + 1) & 255) + 256 * ((yi + 1) & 255)) & 65535
    return (
      (grid[i00] * (1 - u) + grid[i10] * u) * (1 - v) +
      (grid[i01] * (1 - u) + grid[i11] * u) * v
    )
  }
}

export function createPolarTerrain(textures: ProceduralTextures, map: SceneMap): TerrainHandle {
  const group = new THREE.Group()
  const roadSegments = buildWorldSegments(map)
  const tp = map.palette.terrain
  const noise = createNoise2D(820)

  function fbmRidged(x: number, z: number): number {
    let a = (x + z * 0.45) * 0.062 + noise(x * 0.08 + 50, z * 0.08 + 50) * 0.35
    let b = (z - x * 0.36) * 0.072
    let h = 0
    let amp = 1.0
    for (let j = 0; j < 6; j++) {
      const p = 1 - Math.abs(noise(a + 128, b + 128) * 2 - 1)
      h += amp * p * p
      amp *= 0.48 * (0.38 + 0.72 * p)
      const oa = a
      a = (a + b) * 1.42
      b = (b - oa) * 1.42
    }
    return h
  }

  function sampleHeight(wx: number, wz: number): number {
    // Distance to closest elevated highway segment
    let minRoad = 999
    for (const [ax, az, bx, bz] of roadSegments) {
      const d = distToSegment(wx, wz, ax, az, bx, bz)
      if (d < minRoad) minRoad = d
    }

    const ridge = fbmRidged(wx, wz)

    // Outer mountain ring outside playfield (keeps inner tactical arena crisp while framing with epic alpine peaks)
    const rimX = Math.max(0, (Math.abs(wx) - 46) / 26)
    const rimZ = Math.max(0, (Math.abs(wz) - 29) / 22)
    // Keep southern camera sightline lower so peaks never block tactical view
    const southAtten = wz > 28 ? 0.32 : 1.0
    const outerRim = Math.pow(Math.max(rimX, rimZ), 1.45) * southAtten

    // Base valley relief
    let h = -2.6 + ridge * 3.1 + outerRim * (9.5 + ridge * 8.5)

    // Carve dramatic glacial gorge underneath viaduct highways
    if (minRoad < 7.8) {
      const gorgeFactor = Math.max(0, 1 - minRoad / 7.8)
      const smooth = gorgeFactor * gorgeFactor * (3 - 2 * gorgeFactor)
      h = THREE.MathUtils.lerp(h, -4.2 - noise(wx * 0.25 + 40, wz * 0.25 + 40) * 1.4, smooth * 0.88)
    }

    // Engineered rocky/concrete support plateaus for each tower pad
    for (const pad of WORLD_PADS) {
      const d = Math.hypot(wx - pad.x, wz - pad.z)
      if (d < 6.5) {
        const f = Math.max(0, 1 - d / 6.5)
        const s = f * f * (3 - 2 * f)
        h = THREE.MathUtils.lerp(h, 0.35, s)
      }
    }

    // Junction turntable foundation
    const dGate = Math.hypot(wx - JUNCTION_POS.x, wz - JUNCTION_POS.z)
    if (dGate < 7.5) {
      const f = Math.max(0, 1 - dGate / 7.5)
      h = THREE.MathUtils.lerp(h, -0.4, f * f * (3 - 2 * f))
    }

    // Relay Core fortress foundation
    const dCore = Math.hypot(wx - CORE_POS.x, wz - CORE_POS.z)
    if (dCore < 12.5) {
      const f = Math.max(0, 1 - dCore / 12.5)
      h = THREE.MathUtils.lerp(h, 0.2, f * f * (3 - 2 * f))
    }

    // Hangar rock pads
    for (const hg of HANGAR_DEFS) {
      const d = Math.hypot(wx - hg.x, wz - hg.z)
      if (d < 7.5) {
        const f = Math.max(0, 1 - d / 7.5)
        h = THREE.MathUtils.lerp(h, 0.65, f * f * (3 - 2 * f))
      }
    }

    return h
  }

  // Sculpted high-resolution polar terrain mesh
  const width = 180
  const depth = 132
  const segX = 180
  const segZ = 132
  const geo = new THREE.PlaneGeometry(width, depth, segX, segZ)
  geo.rotateX(-Math.PI / 2)

  const pos = geo.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const z = pos.getZ(i)
    pos.setY(i, sampleHeight(x, z))
  }
  geo.computeVertexNormals()

  // Procedural multi-biome vertex coloring (glacial ice, dark basalt cliff, packed blue-snow, sunlit powder snow)
  const norm = geo.attributes.normal as THREE.BufferAttribute
  const colors = new Float32Array(pos.count * 3)
  const colDeepIce = new THREE.Color(tp.deepIce)
  const colBasalt = new THREE.Color(tp.basalt)
  const colMidSnow = new THREE.Color(tp.midSnow)
  const colBrightSnow = new THREE.Color(tp.brightSnow)
  const tmp = new THREE.Color()

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    const ny = norm.getY(i)

    // Elevation snow factor
    const elevT = THREE.MathUtils.clamp((y + 3.4) / 6.2, 0, 1)
    tmp.copy(colDeepIce).lerp(colMidSnow, THREE.MathUtils.smoothstep(elevT, 0.1, 0.56))
    tmp.lerp(colBrightSnow, THREE.MathUtils.smoothstep(elevT, 0.56, 0.97))

    // Steep slopes expose dark volcanic/arctic basalt rock
    const rockFactor = THREE.MathUtils.smoothstep(1 - ny, 0.1, 0.36)
    tmp.lerp(colBasalt, rockFactor * 0.9)

    // Subtle micro-variation so snow never looks flat
    const micro = (noise(x * 0.45 + 17, z * 0.45 + 91) - 0.5) * 0.08
    tmp.offsetHSL(0, 0, micro)

    colors[i * 3] = tmp.r
    colors[i * 3 + 1] = tmp.g
    colors[i * 3 + 2] = tmp.b
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    normalMap: textures.snowNormal,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: textures.snowRoughness,
    roughness: 0.82,
    metalness: 0.06,
  })

  const terrainMesh = new THREE.Mesh(geo, terrainMat)
  terrainMesh.receiveShadow = true
  terrainMesh.castShadow = true
  group.add(terrainMesh)

  // Reflective frozen glacial abyss lake beneath the elevated highways
  const iceGeo = new THREE.PlaneGeometry(160, 110)
  iceGeo.rotateX(-Math.PI / 2)
  const iceMat = new THREE.MeshStandardMaterial({
    map: textures.iceAlbedo,
    roughness: 0.14,
    metalness: 0.38,
    color: new THREE.Color(tp.iceColor),
    emissive: new THREE.Color(tp.iceEmissive),
    emissiveIntensity: tp.iceEmissiveIntensity,
  })
  const iceMesh = new THREE.Mesh(iceGeo, iceMat)
  iceMesh.position.y = ICE_Y
  iceMesh.receiveShadow = true
  group.add(iceMesh)

  // Subtle holographic tactical coordinate grid projected lightly over the arena floor
  const gridUniforms = {
    uTime: { value: 0 },
  }
  const gridMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: gridUniforms,
    vertexShader: `
      varying vec2 vWorldXZ;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldXZ = wp.xz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vWorldXZ;
      void main() {
        vec2 cell = abs(fract(vWorldXZ * 0.2 - 0.5) - 0.5) / fwidth(vWorldXZ * 0.2);
        float line = 1.0 - min(min(cell.x, cell.y), 1.0);

        // Crosshair ticks at grid intersections
        vec2 g = fract(vWorldXZ * 0.2 + 0.5) - 0.5;
        float crossH = step(abs(g.y), 0.015) * step(abs(g.x), 0.075);
        float crossV = step(abs(g.x), 0.015) * step(abs(g.y), 0.075);
        float crossMark = max(crossH, crossV);

        // Radial fade outside tactical zone
        float edgeX = 1.0 - smoothstep(40.0, 50.0, abs(vWorldXZ.x));
        float edgeZ = 1.0 - smoothstep(24.0, 32.0, abs(vWorldXZ.y));
        float mask = edgeX * edgeZ;

        // Subtle radar scan sweep
        float sweep = exp(-pow(mod(vWorldXZ.x + 55.0 - uTime * 9.0, 120.0) - 60.0, 2.0) * 0.05);

        float alpha = (line * 0.032 + crossMark * 0.11 + line * sweep * 0.08) * mask;
        vec3 col = mix(vec3(0.28, 0.78, 0.92), vec3(0.32, 0.95, 0.82), sweep);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  })
  const gridPlane = new THREE.Mesh(new THREE.PlaneGeometry(106, 68), gridMat)
  gridPlane.rotation.x = -Math.PI / 2
  gridPlane.position.y = 0.05
  group.add(gridPlane)

  // Distant Northern Polar Aurora Borealis Curtain (custom GLSL ribbon)
  const auroraUniforms = {
    uTime: { value: 0 },
  }
  const auroraMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: auroraUniforms,
    vertexShader: `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        p.z += sin(p.x * 0.06 + uTime * 0.45) * 4.5 + cos(p.x * 0.11 - uTime * 0.3) * 2.0;
        p.y += sin(p.x * 0.04 + uTime * 0.25) * 1.8;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float wave1 = sin(vUv.x * 16.0 + uTime * 0.65) * 0.5 + 0.5;
        float wave2 = sin(vUv.x * 29.0 - uTime * 0.9 + 1.4) * 0.5 + 0.5;
        float ribbons = pow(wave1 * 0.65 + wave2 * 0.35, 2.2);
        float vFade = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.45, 1.0, vUv.y));
        float hFade = smoothstep(0.0, 0.18, vUv.x) * (1.0 - smoothstep(0.82, 1.0, vUv.x));
        vec3 c1 = vec3(${map.palette.aurora.c1.map((v) => (Number.isInteger(v) ? v.toFixed(1) : String(v))).join(', ')});
        vec3 c2 = vec3(${map.palette.aurora.c2.map((v) => (Number.isInteger(v) ? v.toFixed(1) : String(v))).join(', ')});
        vec3 col = mix(c1, c2, vUv.y * 0.8 + wave2 * 0.2);
        float alpha = ribbons * vFade * hFade * 0.42;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  })
  const auroraGeo = new THREE.PlaneGeometry(190, 32, 64, 8)
  const auroraMesh = new THREE.Mesh(auroraGeo, auroraMat)
  auroraMesh.position.set(0, 22, -62)
  auroraMesh.rotation.x = 0.22
  group.add(auroraMesh)

  return {
    group,
    sampleHeight,
    update(time: number) {
      gridUniforms.uTime.value = time
      auroraUniforms.uTime.value = time
    },
  }
}
