import { routes } from '../../geometry'

/** A polyline route in 2D map coordinates (0..1000 × 0..640). */
export type MapRoute = number[][]

export type Lane = 'upper' | 'lower'

/** Route signpost hanging over the junction area. Position is in 2D map coordinates. */
export interface SceneSign {
  lane: Lane
  x: number
  y: number
  title: string
  sub: string
  accent: string
}

export type Vec3 = [number, number, number]

/** Everything that tints the look of a map. Values are kept exactly as the original Arctic scene. */
export interface ScenePalette {
  background: string
  fog: { color: string; density: number }
  lights: {
    hemi: { sky: string; ground: string; intensity: number }
    sun: { color: string; intensity: number; position: Vec3 }
    rim: { color: string; intensity: number; position: Vec3 }
    warm: { color: string; intensity: number; position: Vec3 }
  }
  terrain: {
    deepIce: string
    basalt: string
    midSnow: string
    brightSnow: string
    iceColor: string
    iceEmissive: string
    iceEmissiveIntensity: number
  }
  /** Aurora ribbon gradient colours (0..1 RGB). */
  aurora: { c1: Vec3; c2: Vec3 }
  /** Stops for the procedural reflection environment (PMREM). Offsets are 0..1 across the equirect height. */
  envSky: Array<[number, string]>
  envAurora: Array<[number, string]>
  envSun: Array<[number, string]>
  envRim: Array<[number, string]>
}

export interface SceneMap {
  id: string
  routes: { upper: MapRoute; lower: MapRoute }
  signs: SceneSign[]
  palette: ScenePalette
}

/** The original first map (Arctic station). Must reproduce the pre-refactor scene exactly. */
export const iceMap: SceneMap = {
  id: 'ice',
  routes: { upper: routes.upper, lower: routes.lower },
  signs: [
    { lane: 'upper', x: 196, y: 66, title: '上路', sub: 'UPPER · LONG', accent: '#7fd4ff' },
    { lane: 'lower', x: 825, y: 515, title: '下路', sub: 'LOWER · DIRECT', accent: '#ffb84d' },
  ],
  palette: {
    background: '#051019',
    fog: { color: '#061522', density: 0.0046 },
    lights: {
      hemi: { sky: '#86cce8', ground: '#0c1c28', intensity: 0.78 },
      sun: { color: '#e4f3ff', intensity: 2.65, position: [-48, 72, -36] },
      rim: { color: '#4ec5f0', intensity: 0.92, position: [54, 26, 48] },
      warm: { color: '#ffaa55', intensity: 0.38, position: [-40, 18, 50] },
    },
    terrain: {
      deepIce: '#09273a',
      basalt: '#13202c',
      midSnow: '#5a8098',
      brightSnow: '#cde6f4',
      iceColor: '#225c7c',
      iceEmissive: '#061e30',
      iceEmissiveIntensity: 0.42,
    },
    aurora: { c1: [0.18, 0.95, 0.78], c2: [0.28, 0.68, 1.0] },
    envSky: [
      [0.0, '#041220'],
      [0.28, '#0c2c44'],
      [0.46, '#26617d'],
      [0.52, '#629ab2'],
      [0.56, '#1a2f40'],
      [1.0, '#06111a'],
    ],
    envAurora: [
      [0, 'rgba(110, 255, 225, 0.85)'],
      [0.5, 'rgba(60, 210, 240, 0.3)'],
      [1, 'rgba(0, 0, 0, 0)'],
    ],
    envSun: [
      [0, 'rgba(255, 240, 210, 1)'],
      [0.35, 'rgba(255, 195, 130, 0.5)'],
      [1, 'rgba(0, 0, 0, 0)'],
    ],
    envRim: [
      [0, 'rgba(175, 235, 255, 0.85)'],
      [1, 'rgba(0, 0, 0, 0)'],
    ],
  },
}
