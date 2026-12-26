import assert from 'node:assert/strict'
import test from 'node:test'

import { isRoundedNumber } from '../../src/renderer/helpers/viewCounts.js'

test('shortens only the counts that YouTube already rounded', () => {
  for (const count of [1000, 1400, 143000, 3500000]) assert.equal(isRoundedNumber(count), true, String(count))
  for (const count of [999, 1234, 12300000, NaN]) assert.equal(isRoundedNumber(count), false, String(count))
})
