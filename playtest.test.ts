import { sameMatch } from './playtest.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
test('playtest log splits sessions when the room changes or the tick goes back', () => {
  assert.equal(sameMatch(undefined, { roomId: 'a', tick: 0 }), false)
  assert.equal(sameMatch({ roomId: 'a', tick: 300 }, { roomId: 'a', tick: 320 }), true)
  // Lobby and map switch: the room is rebuilt with a new id, so the first match is not mixed into the second.
  assert.equal(sameMatch({ roomId: 'a', tick: 900 }, { roomId: 'b', tick: 0 }), false)
  assert.equal(sameMatch({ roomId: 'a', tick: 900 }, { roomId: 'a', tick: 0 }), false)
})
