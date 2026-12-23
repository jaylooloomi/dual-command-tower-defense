import * as THREE from 'three'

export interface ProceduralTextures {
  metalAlbedo: THREE.CanvasTexture
  metalRoughness: THREE.CanvasTexture
  metalBump: THREE.CanvasTexture
  roadAlbedo: THREE.CanvasTexture
  roadBump: THREE.CanvasTexture
  hazardStripe: THREE.CanvasTexture
  snowNormal: THREE.CanvasTexture
  snowRoughness: THREE.CanvasTexture
  iceAlbedo: THREE.CanvasTexture
  panelAlbedo: THREE.CanvasTexture
  panelBump: THREE.CanvasTexture
  softGlow: THREE.CanvasTexture
  dispose: () => void
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d')!]
}

function configureTex(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  srgb = true
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(repeatX, repeatY)
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
  tex.anisotropy = 8
  tex.needsUpdate = true
  return tex
}

// Deterministic hash PRNG for crisp procedural surface micro-detail
function createRng(seed: number) {
  let s = seed | 0
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) | 0
    return (s >>> 0) / 4294967296
  }
}

export function createProceduralTextures(): ProceduralTextures {
  const all: THREE.Texture[] = []
  const track = <T extends THREE.Texture>(t: T): T => {
    all.push(t)
    return t
  }

  // 1. Brushed Armor Gunmetal PBR Set
  const [mCan, mCtx] = makeCanvas(512, 512)
  const [mrCan, mrCtx] = makeCanvas(512, 512)
  const [mbCan, mbCtx] = makeCanvas(512, 512)
  const rng1 = createRng(1042)

  mCtx.fillStyle = '#334656'
  mCtx.fillRect(0, 0, 512, 512)
  mrCtx.fillStyle = '#707070'
  mrCtx.fillRect(0, 0, 512, 512)
  mbCtx.fillStyle = '#808080'
  mbCtx.fillRect(0, 0, 512, 512)

  // Brushed directional grain & micro-scratches
  for (let i = 0; i < 1800; i++) {
    const x = rng1() * 512
    const y = rng1() * 512
    const len = 18 + rng1() * 68
    const bright = rng1() > 0.5
    mCtx.fillStyle = bright ? 'rgba(190,225,245,0.06)' : 'rgba(10,20,28,0.08)'
    mCtx.fillRect(x, y, len, 1)
    mrCtx.fillStyle = bright ? 'rgba(200,200,200,0.08)' : 'rgba(60,60,60,0.08)'
    mrCtx.fillRect(x, y, len, 1)
  }

  // Armor panel seams + bolts
  const drawSeam = (ctx: CanvasRenderingContext2D, col: string, lw: number) => {
    ctx.strokeStyle = col
    ctx.lineWidth = lw
    ctx.strokeRect(8, 8, 240, 240)
    ctx.strokeRect(264, 8, 240, 240)
    ctx.strokeRect(8, 264, 496, 240)
  }
  drawSeam(mCtx, '#15222d', 4)
  drawSeam(mbCtx, '#222222', 5)
  drawSeam(mrCtx, '#c8c8c8', 4)

  // Panel edge bevel highlight
  mCtx.strokeStyle = 'rgba(170,215,235,0.18)'
  mCtx.lineWidth = 1.5
  mCtx.strokeRect(11, 11, 234, 234)
  mCtx.strokeRect(267, 11, 234, 234)
  mCtx.strokeRect(11, 267, 490, 234)

  // Rivets
  const rivets = [
    [22, 22], [234, 22], [22, 234], [234, 234],
    [278, 22], [490, 22], [278, 234], [490, 234],
    [22, 278], [490, 278], [22, 490], [490, 490], [256, 278], [256, 490],
  ]
  for (const [rx, ry] of rivets) {
    mCtx.fillStyle = '#1b2b38'
    mCtx.beginPath(); mCtx.arc(rx, ry, 4.5, 0, Math.PI * 2); mCtx.fill()
    mCtx.fillStyle = '#7395ab'
    mCtx.beginPath(); mCtx.arc(rx - 1, ry - 1, 2.2, 0, Math.PI * 2); mCtx.fill()
    mbCtx.fillStyle = '#e0e0e0'
    mbCtx.beginPath(); mbCtx.arc(rx, ry, 3.5, 0, Math.PI * 2); mbCtx.fill()
  }

  // 2. Industrial Armored Viaduct Road Surface (Grate + Tread + Markings)
  const [rCan, rCtx] = makeCanvas(512, 512)
  const [rbCan, rbCtx] = makeCanvas(512, 512)

  rCtx.fillStyle = '#15232e'
  rCtx.fillRect(0, 0, 512, 512)
  rbCtx.fillStyle = '#686868'
  rbCtx.fillRect(0, 0, 512, 512)

  // Side armored shoulders
  rCtx.fillStyle = '#2d4454'
  rCtx.fillRect(0, 0, 68, 512)
  rCtx.fillRect(444, 0, 68, 512)
  rbCtx.fillStyle = '#b4b4b4'
  rbCtx.fillRect(0, 0, 68, 512)
  rbCtx.fillRect(444, 0, 68, 512)

  // Road deck transverse expansion plates & grip ribs
  for (let y = 0; y < 512; y += 32) {
    rCtx.fillStyle = '#0e1922'
    rCtx.fillRect(68, y, 376, 4)
    rbCtx.fillStyle = '#262626'
    rbCtx.fillRect(68, y, 376, 4)

    rCtx.fillStyle = '#1e3342'
    rCtx.fillRect(80, y + 8, 352, 16)
    rbCtx.fillStyle = '#929292'
    rbCtx.fillRect(80, y + 8, 352, 16)

    // Side drainage grates
    for (let x = 90; x < 420; x += 28) {
      rCtx.fillStyle = '#12212d'
      rCtx.fillRect(x, y + 11, 14, 10)
      rbCtx.fillStyle = '#404040'
      rbCtx.fillRect(x, y + 11, 14, 10)
    }
  }

  // Center tactical lane markings & warning dashes
  rCtx.fillStyle = 'rgba(130, 195, 225, 0.25)'
  rCtx.fillRect(72, 0, 5, 512)
  rCtx.fillRect(435, 0, 5, 512)
  for (let y = 16; y < 512; y += 64) {
    rCtx.fillStyle = 'rgba(215, 240, 255, 0.35)'
    rCtx.fillRect(251, y, 10, 34)
  }

  // Subtle frost accumulation along road edges
  const rng2 = createRng(991)
  for (let i = 0; i < 600; i++) {
    const edge = rng2() > 0.5 ? rng2() * 90 : 422 + rng2() * 90
    const y = rng2() * 512
    rCtx.fillStyle = `rgba(210, 238, 252, ${0.05 + rng2() * 0.14})`
    rCtx.fillRect(edge, y, 4 + rng2() * 12, 2 + rng2() * 6)
  }

  // 3. Industrial Hazard Chevron Stripe
  const [hCan, hCtx] = makeCanvas(256, 256)
  hCtx.fillStyle = '#192229'
  hCtx.fillRect(0, 0, 256, 256)
  hCtx.fillStyle = '#e8a234'
  for (let i = -256; i < 512; i += 48) {
    hCtx.beginPath()
    hCtx.moveTo(i, 0)
    hCtx.lineTo(i + 24, 0)
    hCtx.lineTo(i + 24 + 256, 256)
    hCtx.lineTo(i + 256, 256)
    hCtx.closePath()
    hCtx.fill()
  }
  // Scuff weathering on hazard stripes
  for (let i = 0; i < 400; i++) {
    hCtx.fillStyle = 'rgba(14,22,28,0.25)'
    hCtx.fillRect(rng2() * 256, rng2() * 256, 3 + rng2() * 9, 2)
  }

  // 4. Arctic Snow Wind-Drift Micro-Bump & Roughness
  const [sCan, sCtx] = makeCanvas(512, 512)
  const [srCan, srCtx] = makeCanvas(512, 512)
  const rng3 = createRng(7721)
  sCtx.fillStyle = '#8080ff'
  sCtx.fillRect(0, 0, 512, 512)
  srCtx.fillStyle = '#a8a8a8'
  srCtx.fillRect(0, 0, 512, 512)

  // Wind-swept snow ripples (sastrugi)
  for (let i = 0; i < 240; i++) {
    const x = rng3() * 512
    const y = rng3() * 512
    const w = 40 + rng3() * 140
    const h = 4 + rng3() * 14
    const grad = sCtx.createLinearGradient(x, y - h, x, y + h)
    grad.addColorStop(0, 'rgba(165, 165, 255, 0.22)')
    grad.addColorStop(0.5, 'rgba(128, 128, 255, 0.0)')
    grad.addColorStop(1, 'rgba(92, 92, 240, 0.22)')
    sCtx.fillStyle = grad
    sCtx.beginPath()
    sCtx.ellipse(x, y, w * 0.5, h * 0.5, -0.22, 0, Math.PI * 2)
    sCtx.fill()
  }
  // Sparkling ice crystal micro-glints in roughness map
  for (let i = 0; i < 3500; i++) {
    const x = rng3() * 512
    const y = rng3() * 512
    const v = rng3() > 0.85 ? 25 : 130 + Math.floor(rng3() * 90)
    srCtx.fillStyle = `rgb(${v},${v},${v})`
    srCtx.fillRect(x, y, 2, 2)
  }

  // 5. Deep Glacial Cracked Ice Albedo
  const [iCan, iCtx] = makeCanvas(512, 512)
  const igrad = iCtx.createRadialGradient(256, 256, 30, 256, 256, 360)
  igrad.addColorStop(0, '#103b54')
  igrad.addColorStop(0.55, '#0b2a3e')
  igrad.addColorStop(1, '#061a29')
  iCtx.fillStyle = igrad
  iCtx.fillRect(0, 0, 512, 512)
  // Frozen stress fractures
  for (let i = 0; i < 42; i++) {
    let cx = rng3() * 512
    let cy = rng3() * 512
    iCtx.strokeStyle = `rgba(145, 225, 255, ${0.14 + rng3() * 0.25})`
    iCtx.lineWidth = 0.8 + rng3() * 1.8
    iCtx.beginPath()
    iCtx.moveTo(cx, cy)
    for (let s = 0; s < 5; s++) {
      cx += (rng3() - 0.5) * 90
      cy += (rng3() - 0.5) * 90
      iCtx.lineTo(cx, cy)
    }
    iCtx.stroke()
  }

  // 6. Sci-Fi Hangar Ribbed Cladding Panel
  const [pCan, pCtx] = makeCanvas(512, 256)
  const [pbCan, pbCtx] = makeCanvas(512, 256)
  pCtx.fillStyle = '#4f697a'
  pCtx.fillRect(0, 0, 512, 256)
  pbCtx.fillStyle = '#707070'
  pbCtx.fillRect(0, 0, 512, 256)
  for (let x = 0; x < 512; x += 32) {
    pCtx.fillStyle = '#253948'
    pCtx.fillRect(x, 0, 6, 256)
    pCtx.fillStyle = '#87a6b8'
    pCtx.fillRect(x + 6, 0, 4, 256)
    pbCtx.fillStyle = '#202020'
    pbCtx.fillRect(x, 0, 6, 256)
    pbCtx.fillStyle = '#d8d8d8'
    pbCtx.fillRect(x + 6, 0, 18, 256)
  }
  pCtx.fillStyle = '#1b2c38'
  pCtx.fillRect(0, 120, 512, 10)
  // Warm illuminated recessed slit windows
  for (let x = 44; x < 480; x += 64) {
    pCtx.fillStyle = '#0d1822'
    pCtx.fillRect(x, 185, 34, 18)
    pCtx.fillStyle = '#ffbc5e'
    pCtx.fillRect(x + 4, 189, 26, 10)
  }

  // 7. Radial Soft Glow Particle Texture
  const [gCan, gCtx] = makeCanvas(128, 128)
  const gGrad = gCtx.createRadialGradient(64, 64, 0, 64, 64, 64)
  gGrad.addColorStop(0, 'rgba(255,255,255,1)')
  gGrad.addColorStop(0.28, 'rgba(255,255,255,0.72)')
  gGrad.addColorStop(0.65, 'rgba(255,255,255,0.16)')
  gGrad.addColorStop(1, 'rgba(255,255,255,0)')
  gCtx.fillStyle = gGrad
  gCtx.fillRect(0, 0, 128, 128)

  return {
    metalAlbedo: track(configureTex(mCan, 1, 1, true)),
    metalRoughness: track(configureTex(mrCan, 1, 1, false)),
    metalBump: track(configureTex(mbCan, 1, 1, false)),
    roadAlbedo: track(configureTex(rCan, 1, 1, true)),
    roadBump: track(configureTex(rbCan, 1, 1, false)),
    hazardStripe: track(configureTex(hCan, 4, 1, true)),
    snowNormal: track(configureTex(sCan, 14, 10, false)),
    snowRoughness: track(configureTex(srCan, 14, 10, false)),
    iceAlbedo: track(configureTex(iCan, 4, 3, true)),
    panelAlbedo: track(configureTex(pCan, 1, 1, true)),
    panelBump: track(configureTex(pbCan, 1, 1, false)),
    softGlow: track(configureTex(gCan, 1, 1, true)),
    dispose() {
      for (const t of all) t.dispose()
    },
  }
}

/**
 * Generates a high-dynamic-range procedural Arctic Twilight + Aurora Environment Map
 * via PMREMGenerator so metallic surfaces catch crisp polar sky and amber horizon reflections.
 */
export function createArcticEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer)
  pmrem.compileEquirectangularShader()

  const [can, ctx] = makeCanvas(512, 256)
  const sky = ctx.createLinearGradient(0, 0, 0, 256)
  sky.addColorStop(0.0, '#041220')
  sky.addColorStop(0.28, '#0c2c44')
  sky.addColorStop(0.46, '#26617d')
  sky.addColorStop(0.52, '#629ab2')
  sky.addColorStop(0.56, '#1a2f40')
  sky.addColorStop(1.0, '#06111a')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, 512, 256)

  // Cold cyan aurora band in upper sky
  const aurora = ctx.createRadialGradient(180, 62, 10, 180, 62, 160)
  aurora.addColorStop(0, 'rgba(110, 255, 225, 0.85)')
  aurora.addColorStop(0.5, 'rgba(60, 210, 240, 0.3)')
  aurora.addColorStop(1, 'rgba(0, 0, 0, 0)')
  ctx.fillStyle = aurora
  ctx.fillRect(0, 0, 512, 140)

  // Low polar sun / warm industrial horizon bounce
  const sun = ctx.createRadialGradient(110, 118, 4, 110, 118, 75)
  sun.addColorStop(0, 'rgba(255, 240, 210, 1)')
  sun.addColorStop(0.35, 'rgba(255, 195, 130, 0.5)')
  sun.addColorStop(1, 'rgba(0, 0, 0, 0)')
  ctx.fillStyle = sun
  ctx.fillRect(0, 60, 240, 120)

  // Rim bounce light on opposite horizon
  const rim = ctx.createRadialGradient(410, 122, 6, 410, 122, 95)
  rim.addColorStop(0, 'rgba(175, 235, 255, 0.85)')
  rim.addColorStop(1, 'rgba(0, 0, 0, 0)')
  ctx.fillStyle = rim
  ctx.fillRect(280, 60, 232, 140)

  const envTex = new THREE.CanvasTexture(can)
  envTex.mapping = THREE.EquirectangularReflectionMapping
  envTex.colorSpace = THREE.SRGBColorSpace
  const rt = pmrem.fromEquirectangular(envTex)
  envTex.dispose()
  pmrem.dispose()
  return rt.texture
}

export function createTextSprite(
  title: string,
  subtitle: string,
  accent = '#7fd4ff',
  scaleW = 8.4,
  scaleH = 3.2
): THREE.Sprite {
  const [can, ctx] = makeCanvas(420, 160)
  ctx.clearRect(0, 0, 420, 160)

  // Translucent dark tactical glass plate
  ctx.fillStyle = 'rgba(6, 17, 26, 0.86)'
  ctx.beginPath()
  ctx.roundRect(10, 16, 400, 128, 12)
  ctx.fill()

  // Crisp left accent bar
  ctx.fillStyle = accent
  ctx.fillRect(10, 16, 10, 128)

  // Subtle top/bottom border
  ctx.strokeStyle = 'rgba(140, 210, 235, 0.35)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.roundRect(10, 16, 400, 128, 12)
  ctx.stroke()

  // Main Traditional Chinese label
  ctx.font = '700 58px "Noto Sans TC", "Microsoft JhengHei", sans-serif'
  ctx.fillStyle = '#effaff'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(title, 44, 68)

  // Subtitle telemetry code
  ctx.font = '600 24px "JetBrains Mono", "Consolas", monospace'
  ctx.fillStyle = accent
  ctx.fillText(subtitle, 46, 118)

  const tex = new THREE.CanvasTexture(can)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    toneMapped: false,
  })
  const sprite = new THREE.Sprite(mat)
  sprite.scale.set(scaleW, scaleH, 1)
  return sprite
}
