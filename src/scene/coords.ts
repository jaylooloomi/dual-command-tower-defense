import { pads, along } from '../../geometry'
import type { Lane, SceneMap } from './maps'

export const MAP_W = 1000
export const MAP_H = 640
export const WORLD_SCALE = 0.1

export const ROAD_Y = 2.0
export const PAD_Y = 2.35
export const GATE_Y = 2.15
export const CORE_Y = 2.0
export const ICE_Y = -4.6

export function toWorldX(x: number): number {
  return (x - MAP_W * 0.5) * WORLD_SCALE
}

export function toWorldZ(y: number): number {
  return (y - MAP_H * 0.5) * WORLD_SCALE
}

export function toWorld(x: number, y: number, elevation = 0): [number, number, number] {
  return [toWorldX(x), elevation, toWorldZ(y)]
}

export function lanePositionWorld(map: SceneMap, lane: Lane, p: number, elevation = ROAD_Y): [number, number, number] {
  const pt = along(map.routes[lane], Math.max(0, Math.min(1, p)))
  return [toWorldX(pt.x), elevation, toWorldZ(pt.y)]
}

export function laneHeading(map: SceneMap, lane: Lane, p: number): number {
  const p0 = Math.max(0, Math.min(0.995, p))
  const p1 = Math.min(1, p0 + 0.006)
  const a = along(map.routes[lane], p0)
  const b = along(map.routes[lane], p1)
  return Math.atan2(b.y - a.y, b.x - a.x)
}

export const ENTRY_ROUTE: number[][] = [[0, 330], [198, 330]]
export const CORE_CONDUIT_ROUTE: number[][] = [[850, 330], [1000, 330]]

export const WORLD_PADS = pads.map((p, index) => ({
  index,
  x2d: p.x,
  y2d: p.y,
  x: toWorldX(p.x),
  y: PAD_Y,
  z: toWorldZ(p.y),
  lane: (index < 3 ? 'lower' : 'upper') as 'lower' | 'upper',
}))

export const JUNCTION_POS = { x: toWorldX(198), y: GATE_Y, z: toWorldZ(330) }
export const CORE_POS = { x: toWorldX(897), y: CORE_Y, z: toWorldZ(330) }

export const HANGAR_DEFS = [
  { x: toWorldX(909), z: toWorldZ(188), rot: Math.PI / 4, scale: 1.0 },
  { x: toWorldX(974), z: toWorldZ(246), rot: 0, scale: 0.95 },
  { x: toWorldX(68), z: toWorldZ(557), rot: -Math.PI / 4, scale: 1.05 },
  { x: toWorldX(23), z: toWorldZ(598), rot: -Math.PI / 4, scale: 0.9 },
  { x: toWorldX(42), z: toWorldZ(494), rot: -Math.PI / 4, scale: 0.92 },
]

export { pads }
