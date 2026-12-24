import { planProgressPercent } from './src/plan-progress.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

test('rule mode: first batch waits 100 ticks', () => {
  // Gate opened at tick 0, planned release at the 100-tick opening deadline.
  assert.equal(planProgressPercent({ tick: 0, windowStart: 0, executeAtTick: 100, idle: false }), 0)
  assert.equal(planProgressPercent({ tick: 50, windowStart: 0, executeAtTick: 100, idle: false }), 50)
  assert.equal(planProgressPercent({ tick: 100, windowStart: 0, executeAtTick: 100, idle: false }), 100)
})

test('rule mode: later batches wait 180 ticks', () => {
  // Previous batch released at tick 400; next gate opens with a 180-tick window.
  assert.equal(planProgressPercent({ tick: 490, windowStart: 400, executeAtTick: 580, idle: false }), 50)
})

test('Codex captain: first batch waits 600 ticks, not 100', () => {
  // The old fixed 100-tick window would have shown 100% at tick 100 here.
  assert.ok(Math.abs(planProgressPercent({ tick: 100, windowStart: 0, executeAtTick: 600, idle: false }) - 100 / 6) < 1e-9)
  assert.equal(planProgressPercent({ tick: 300, windowStart: 0, executeAtTick: 600, idle: false }), 50)
})

test('captain releases early: the bar fills to the earlier planned tick', () => {
  // Gate opened at 0 with a 600-tick deadline; captain set the release at tick 100 + 30 ticks.
  assert.ok(Math.abs(planProgressPercent({ tick: 100, windowStart: 0, executeAtTick: 130, idle: false }) - (100 / 130) * 100) < 1e-9)
  assert.equal(planProgressPercent({ tick: 130, windowStart: 0, executeAtTick: 130, idle: false }), 100)
})

test('no tower built yet: the bar stays at 0', () => {
  assert.equal(planProgressPercent({ tick: 80, windowStart: 0, executeAtTick: 600, idle: true }), 0)
})

test('never leaves 0–100 and survives a degenerate window', () => {
  assert.equal(planProgressPercent({ tick: 900, windowStart: 0, executeAtTick: 600, idle: false }), 100)
  assert.equal(planProgressPercent({ tick: -5, windowStart: 0, executeAtTick: 600, idle: false }), 0)
  assert.equal(planProgressPercent({ tick: 10, windowStart: 50, executeAtTick: 50, idle: false }), 100)
})
