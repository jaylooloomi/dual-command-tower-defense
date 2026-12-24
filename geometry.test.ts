import { test } from 'node:test'
import assert from 'node:assert/strict'
import { along, position, routes } from './geometry.ts'

test('along returns the route end point at p=1, not a fixed point', () => {
  assert.deepEqual(along([[0, 0], [1, 1], [2, 2], [3, 3]], 1), { x: 3, y: 3 })
})

test('the two real routes still end at the station core at p=1', () => {
  assert.deepEqual(position('upper', 1), { x: 850, y: 330 })
  assert.deepEqual(position('lower', 1), { x: 850, y: 330 })
  assert.deepEqual(along(routes.upper, 1), { x: 850, y: 330 })
})
