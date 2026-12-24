import { ridge, routes } from '../../geometry'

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

/** The second map (暮光裂谷): same pads, start and end, different route. Low warm sun, violet shade, rose snow. */
export const ridgeMap: SceneMap = {
  id: 'ridge',
  routes: { upper: ridge.upper, lower: ridge.lower },
  signs: [
    { lane: 'upper', x: 196, y: 66, title: '上路', sub: 'UPPER · LONGER', accent: '#f2a7c3' },
    { lane: 'lower', x: 825, y: 515, title: '下路', sub: 'LOWER · SHORTER', accent: '#ffb27a' },
  ],
  palette: {
    background: '#2b1d35',
    fog: { color: '#3b2842', density: 0.0048 },
    lights: {
      hemi: { sky: '#9a8be0', ground: '#3a2440', intensity: 1.0 },
      sun: { color: '#ffb48a', intensity: 3.2, position: [-86, 55, 40] },
      rim: { color: '#8fa6ff', intensity: 0.7, position: [58, 34, -54] },
      warm: { color: '#ff8f63', intensity: 0.35, position: [46, 14, 62] },
    },
    terrain: {
      deepIce: '#352b4d',
      basalt: '#2a2233',
      midSnow: '#9a86ad',
      brightSnow: '#f2dbe4',
      iceColor: '#5a4a7a',
      iceEmissive: '#1c1430',
      iceEmissiveIntensity: 0.4,
    },
    aurora: { c1: [0.92, 0.6, 0.7], c2: [0.62, 0.48, 0.9] },
    envSky: [
      [0.0, '#140d1c'],
      [0.3, '#2f2140'],
      [0.46, '#7a5a7e'],
      [0.52, '#d59a8a'],
      [0.56, '#3a2a44'],
      [1.0, '#120c18'],
    ],
    envAurora: [
      [0, 'rgba(240, 170, 205, 0.7)'],
      [0.5, 'rgba(150, 110, 220, 0.25)'],
      [1, 'rgba(0, 0, 0, 0)'],
    ],
    envSun: [
      [0, 'rgba(255, 205, 160, 1)'],
      [0.35, 'rgba(255, 150, 110, 0.5)'],
      [1, 'rgba(0, 0, 0, 0)'],
    ],
    envRim: [
      [0, 'rgba(190, 175, 255, 0.8)'],
      [1, 'rgba(0, 0, 0, 0)'],
    ],
  },
}

export type StationId = 'ice' | 'ridge'

/** Text that changes with the map. The ice values are the original wording, unchanged. */
export interface StationCopy {
  /** Name on the briefing button */
  label: string
  name: string
  code: string
  english: string
  title: string
  description: string
  kicker: string
  briefingTitle: string
  /** Briefing paragraph; may contain <strong> */
  briefingLead: string
  canvasLabel: string
  banner: string
  upperHint: string
  lowerIntro: string
  debriefKicker: string
  debriefTitle: string
  finalWave: string
}

export const stationMaps: Record<StationId, SceneMap> = { ice: iceMap, ridge: ridgeMap }

export const stationCopy: Record<StationId, StationCopy> = {
  ice: {
    label: '極地中繼站',
    name: '極地中繼站',
    code: 'STATION 07',
    english: 'POLAR OUTPOST 07',
    title: '雙路指揮 · 極地中繼站 STATION 07',
    description:
      '極地中繼站 3D 雙路指揮塔防：與 AI 岔口班長協同部署防禦陣列、即時調度路線與電力過載，守衛極地核心。',
    kicker: 'STATION 07 // DEFENSE PROTOCOL',
    briefingTitle: '極地中繼站防衛作戰',
    briefingLead:
      '你指揮 <strong>8 座防禦塔基座</strong> 與電力過載系統，<strong>岔口班長</strong> 負責即時分流上下路線與釋放批次。守住極地核心，撐過五波強襲。',
    canvasLabel: '極地中繼站 3D 戰術場域，點選加號建造防禦塔，右鍵拖曳旋轉視角',
    banner: '極地中繼站進入戰備',
    upperHint: '上路較長，可喊「走上路」爭取輸出時間',
    lowerIntro: '你管建造，我控閘。下路短，先在亮點部署火力。',
    debriefKicker: 'MISSION ACCOMPLISHED // STATION 07 SECURED',
    debriefTitle: '極地核心防守成功',
    finalWave: '最終總攻 · 全力守住極地核心',
  },
  ridge: {
    label: '暮光裂谷',
    name: '暮光裂谷',
    code: 'STATION 08',
    english: 'TWILIGHT RIDGE 08',
    title: '雙路指揮 · 暮光裂谷 STATION 08',
    description: '暮光裂谷 3D 雙路指揮塔防：與 AI 岔口班長協同部署防禦陣列、即時調度路線與電力過載，守住裂谷核心。',
    kicker: 'STATION 08 // DEFENSE PROTOCOL',
    briefingTitle: '暮光裂谷防衛作戰',
    briefingLead:
      '你指揮 <strong>8 座防禦塔基座</strong> 與電力過載系統，<strong>岔口班長</strong> 負責即時分流上下路線與釋放批次。兩路看起來差不多長，但敵人走上路要多花四成時間。守住裂谷核心，撐過五波強襲。',
    canvasLabel: '暮光裂谷 3D 戰術場域，點選加號建造防禦塔，右鍵拖曳旋轉視角',
    banner: '暮光裂谷進入戰備',
    upperHint: '上路要走比較久，可喊「走上路」爭取輸出時間',
    lowerIntro: '你管建造，我控閘。下路來得快，先在亮點部署火力。',
    debriefKicker: 'MISSION ACCOMPLISHED // STATION 08 SECURED',
    debriefTitle: '裂谷核心防守成功',
    finalWave: '最終總攻 · 全力守住裂谷核心',
  },
}
