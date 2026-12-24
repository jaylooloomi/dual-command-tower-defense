/**
 * Fill of the gate countdown bar, 0–100.
 *
 * The window runs from when the server opened the gate (`windowStart`) to the planned release
 * (`executeAtTick`). Rule mode waits 100 ticks before the first batch and 180 after, the Codex
 * captain 600, and a captain that releases early shortens the window. Measuring against the
 * planned release keeps the bar honest in all of these, instead of assuming a fixed length.
 */
export function planProgressPercent(opts: {
  tick: number
  windowStart: number
  executeAtTick: number
  /** Guided opening before the first tower: the bar stays empty until the player builds. */
  idle: boolean
}): number {
  if (opts.idle) return 0
  const span = opts.executeAtTick - opts.windowStart
  if (span <= 0) return 100
  const pct = ((opts.tick - opts.windowStart) / span) * 100
  return Math.max(0, Math.min(100, pct))
}
