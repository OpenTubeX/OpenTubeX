import assert from 'node:assert/strict'
import test from 'node:test'

import { removeBilibiliApiOrigin } from '../../src/bilibiliApiOrigin.js'

test('sends requests to Bilibili\'s APIs without the app\'s origin', () => {
  for (const url of ['https://api.bilibili.com/x/web-interface/card?mid=1', 'https://api.live.bilibili.com/room/v1/Room/get_status_info_by_uids', 'https://app.bilibili.com/x/v2/search']) {
    const headers = { origin: 'app://bundle', Accept: '*/*' }
    removeBilibiliApiOrigin(new URL(url), headers)
    assert.deepEqual(headers, { Accept: '*/*' })
  }
})

test('keeps the origin of requests to other hosts', () => {
  for (const url of ['https://www.bilibili.com/video/BV1xx411c7mD', 'https://api.bilibili.com.evil.test/x', 'http://api.bilibili.com/x']) {
    const headers = { Origin: 'app://bundle' }
    removeBilibiliApiOrigin(new URL(url), headers)
    assert.equal(headers.Origin, 'app://bundle')
  }
})
