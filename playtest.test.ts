import { clientId } from './src/client-id.ts'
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

test('playtest sample IDs work on LAN HTTP without randomUUID', () => {
  const source = { getRandomValues: crypto.getRandomValues.bind(crypto) }
  const id = clientId(source)
  assert.match(id, /^[0-9a-f]{32}$/)
  assert.notEqual(clientId(source), id)
})
