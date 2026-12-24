import { guardrailPieces, MITER_MIN, RAIL_OVERHANG } from './src/scene/railing.ts'
import { ridge, routes } from './geometry.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

// Same world mapping as src/scene/coords.ts
const world = (route: number[][]): Array<[number, number]> => route.map(([x, y]) => [(x - 500) * 0.1, (y - 320) * 0.1])

// The original, unmitred rail formula from structures.ts, kept here as the reference for the first map
function originalRails(points: Array<[number, number]>, width: number) {
  const out: Array<{ cx: number; cz: number; length: number; angle: number }> = []
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1]
    const [bx, bz] = points[i]
    const len = Math.hypot(bx - ax, bz - az)
    const angle = Math.atan2(bz - az, bx - ax)
    const mx = (ax + bx) * 0.5
    const mz = (az + bz) * 0.5
    for (const side of [-1, 1]) {
      out.push({
        cx: mx - Math.sin(angle) * side * (width * 0.5 + 0.12),
        cz: mz + Math.cos(angle) * side * (width * 0.5 + 0.12),
        length: len + 0.4,
        angle,
      })
    }
  }
  return out
}

const turnAt = (points: Array<[number, number]>, i: number) => {
  const a1 = Math.atan2(points[i][1] - points[i - 1][1], points[i][0] - points[i - 1][0])
  const a2 = Math.atan2(points[i + 1][1] - points[i][1], points[i + 1][0] - points[i][0])
  return Math.atan2(Math.sin(a2 - a1), Math.cos(a2 - a1))
}

test('first map rails are unchanged', () => {
  const cases: Array<[number[][], number]> = [
    [routes.upper, 4.4],
    [routes.lower, 4.5],
    [[[0, 330], [198, 330]], 4.8],
    [[[850, 330], [1000, 330]], 6.2],
  ]
  for (const [route, width] of cases) {
    const points = world(route)
    const got = guardrailPieces(points, width)
    const want = originalRails(points, width)
    assert.equal(got.length, want.length)
    got.forEach((piece, k) => {
      assert.ok(Math.abs(piece.cx - want[k].cx) < 1e-9, 'cx')
      assert.ok(Math.abs(piece.cz - want[k].cz) < 1e-9, 'cz')
      assert.ok(Math.abs(piece.length - want[k].length) < 1e-9, 'length')
      assert.ok(Math.abs(piece.angle - want[k].angle) < 1e-9, 'angle')
    })
  }
})

test('first map has no joint sharper than the mitre threshold', () => {
  for (const route of [routes.upper, routes.lower]) {
    const points = world(route)
    for (let i = 1; i < points.length - 1; i++) assert.ok(Math.abs(turnAt(points, i)) < MITER_MIN)
  }
})

test('very short spans, hairpins and repeated points give finite, non-negative rails', () => {
  const shortMiddle: Array<[number, number]> = [[0, 0], [0.1, 0], [0.1, 3], [0.2, 3]]
  const hairpin: Array<[number, number]> = [[0, 0], [10, 0], [0, 0.5]]
  const repeated: Array<[number, number]> = [[0, 0], [0, 0], [5, 0]]
  for (const points of [shortMiddle, hairpin, repeated]) {
    for (const p of guardrailPieces(points, 4.5)) {
      assert.ok(Number.isFinite(p.cx) && Number.isFinite(p.cz) && Number.isFinite(p.length) && Number.isFinite(p.angle))
      assert.ok(p.length >= 0)
    }
  }
})

test('a hairpin does not push its rails past twice the offset', () => {
  const offset = 4.5 * 0.5 + 0.12
  const pieces = guardrailPieces([[0, 0], [10, 0], [0, 0.5]], 4.5).filter((p) => p.segment === 0)
  for (const p of pieces) assert.ok(p.length <= 10 + RAIL_OVERHANG * 2 + 4 * offset, `length ${p.length}`)
})

test('ridge lower sharp corners: rails meet at the joint and inner rails are shortened', () => {
  const points = world(ridge.lower)
  const pieces = guardrailPieces(points, 4.5)
  const corners: number[] = []
  for (let i = 1; i < points.length - 1; i++) if (Math.abs(turnAt(points, i)) > MITER_MIN) corners.push(i)
  assert.deepEqual(corners, [2, 3, 6, 7])
  const ends = (p: (typeof pieces)[number]) => {
    const dx = (Math.cos(p.angle) * p.length) / 2
    const dz = (Math.sin(p.angle) * p.length) / 2
    return { start: [p.cx - dx, p.cz - dz], end: [p.cx + dx, p.cz + dz] }
  }
  for (const joint of corners) {
    const spanLen = Math.hypot(points[joint][0] - points[joint - 1][0], points[joint][1] - points[joint - 1][1])
    for (const side of [-1, 1] as const) {
      const before = pieces.find((p) => p.segment === joint - 1 && p.side === side)!
      const after = pieces.find((p) => p.segment === joint && p.side === side)!
      const [ex, ez] = ends(before).end
      const [sx, sz] = ends(after).start
      assert.ok(Math.hypot(ex - sx, ez - sz) < 1e-9, `joint ${joint} side ${side} gap`)
      if (Math.sign(turnAt(points, joint)) === side) assert.ok(before.length < spanLen + RAIL_OVERHANG - 1e-6, `joint ${joint} inner rail shortened`)
      else assert.ok(before.length > spanLen + RAIL_OVERHANG + 1e-6, `joint ${joint} outer rail extended`)
    }
  }
})
