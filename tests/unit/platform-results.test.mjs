import assert from 'node:assert/strict'
import test from 'node:test'

import { appendPlatformResults } from '../../src/platforms/results.js'

const item = (id, platform = 'twitch') => ({ kind: 'item', item: { platform, id } })

test('a later page leaves out the results the list has already', () => {
  const results = [item('1'), item('2')]
  // Live streams that gained viewers between the requests come again
  const appended = appendPlatformResults(results, [item('2'), item('3'), item('3'), item('2', 'youtube'), { kind: 'channel', channel: { platform: 'twitch', id: '1' } }])
  assert.deepEqual(appended.map(result => [result.kind, (result.item ?? result.channel).platform, (result.item ?? result.channel).id]), [
    ['item', 'twitch', '1'], ['item', 'twitch', '2'], ['item', 'twitch', '3'], ['item', 'youtube', '2'], ['channel', 'twitch', '1']
  ])
  // A page of repeats keeps the list as it is
  assert.equal(appendPlatformResults(results, [item('1')]), results)
})
