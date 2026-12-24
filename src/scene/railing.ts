// Guardrail layout for a viaduct. Pure math, no three.js, so it can be tested in node.
//
// Each side of each span gets one rail. Joints that turn by more than MITER_MIN are mitred:
// on the inside of the turn the rail stops where the two offset lines cross, on the outside
// it runs past the joint by the same amount. Gentler joints keep the original overhang.

export interface RailPiece {
  segment: number
  side: -1 | 1
  /** Centre in world x/z */
  cx: number
  cz: number
  /** Length along the span direction, world units */
  length: number
  /** Span direction angle, atan2(dz, dx) */
  angle: number
}

export const MITER_MIN = (50 * Math.PI) / 180
/** Each rail is 0.4 longer than its span, 0.2 past each joint. */
export const RAIL_OVERHANG = 0.2

function wrap(a: number): number {
  while (a > Math.PI) a -= 2 * Math.PI
  while (a <= -Math.PI) a += 2 * Math.PI
  return a
}

/** points are [x, z] in world units; width is the deck width of the viaduct */
export function guardrailPieces(points: Array<[number, number]>, width: number, sides: Array<-1 | 1> = [-1, 1]): RailPiece[] {
  const offset = width * 0.5 + 0.12
  const spans = points.slice(1).map(([bx, bz], i) => {
    const [ax, az] = points[i]
    const dx = bx - ax
    const dz = bz - az
    return { ax, az, len: Math.hypot(dx, dz), angle: Math.atan2(dz, dx) }
  })
  // Turn at joint i (between span i-1 and span i), signed: positive turns toward the +1 side.
  const turnAt = (i: number) => wrap(spans[i].angle - spans[i - 1].angle)
  // How far a mitred rail moves past the joint. Capped at twice the offset: a near hairpin would
  // otherwise send the rail far out, and tan() blows up at a full turn.
  const shift = (turn: number) => Math.min(offset * Math.tan(Math.abs(turn) / 2), 2 * offset)
  const pieces: RailPiece[] = []
  spans.forEach((span, i) => {
    for (const side of sides) {
      let start = -RAIL_OVERHANG
      let end = span.len + RAIL_OVERHANG
      if (i > 0) {
        const turn = turnAt(i)
        if (Math.abs(turn) > MITER_MIN) {
          const t = shift(turn)
          start = Math.sign(turn) === side ? t : -t
        }
      }
      if (i + 1 < spans.length) {
        const turn = turnAt(i + 1)
        if (Math.abs(turn) > MITER_MIN) {
          const t = shift(turn)
          end = span.len + (Math.sign(turn) === side ? -t : t)
        }
      }
      const along = (start + end) / 2
      const nx = -Math.sin(span.angle) * side * offset
      const nz = Math.cos(span.angle) * side * offset
      pieces.push({
        segment: i,
        side: side as -1 | 1,
        cx: span.ax + Math.cos(span.angle) * along + nx,
        cz: span.az + Math.sin(span.angle) * along + nz,
        // Never negative: a very short span with mitred joints on both ends would otherwise invert
        length: Math.max(0, end - start),
        angle: span.angle,
      })
    }
  })
  return pieces
}
