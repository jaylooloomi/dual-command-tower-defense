import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startGate } from './src/start-gate.ts'

function mount() {
  let finish!: () => void, fail!: () => void
  const ready = new Promise<void>((resolve, reject) => { finish = resolve; fail = reject })
  return { ready, finish, fail }
}
function fixture() {
  const state = { station: mount(), roomId: 'a', socket: {}, allowed: true, sent: 0, failures: 0 }
  const click = startGate(() => state.allowed ? { ...state } : undefined,
    () => state.sent++, () => state.failures++)
  return { state, click }
}
test('both start buttons wait for warmup and send once until the next room', async () => {
  const { state, click } = fixture()
  const first = click()
  await click()
  assert.equal(state.sent, 0)
  state.station.finish()
  await first
  await click()
  assert.equal(state.sent, 1)
  state.roomId = 'b'
  await click()
  assert.equal(state.sent, 2)
})
test('rapid ice to ridge to ice ignores disposed stations resolving out of order', async () => {
  const { state, click } = fixture()
  const ice = state.station, a = click()
  const ridge = state.station = mount(), b = click()
  state.station = mount()
  const c = click()
  ridge.finish()
  ice.finish()
  await Promise.all([a,b])
  assert.equal(state.sent, 0)
  state.station.finish()
  await c
  assert.equal(state.sent, 1)
})
test('changed mount, room, socket or phase cancels the pending start', async () => {
  for (const patch of [{ station: mount() }, { roomId: 'b' }, { socket: {} }, { allowed: false }]) {
    const { state, click } = fixture()
    const old = state.station, pending = click()
    Object.assign(state, patch)
    old.finish()
    await pending
    assert.equal(state.sent, 0)
  }
})
test('failed warmup allows retry on a replacement mount', async () => {
  const { state, click } = fixture()
  const pending = click()
  state.station.fail()
  await pending
  assert.equal(state.failures, 1)
  assert.equal(state.sent, 0)
  state.station = mount()
  state.station.finish()
  await click()
  assert.equal(state.sent, 1)
})
