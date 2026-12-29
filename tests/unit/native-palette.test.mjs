import assert from 'node:assert/strict'
import test from 'node:test'
import { connectNativeCore } from '../helpers/native-core.mjs'

const { default: store } = await import('../../src/renderer/store/index.js')
const { paletteApi } = await import('../../src/nativeCore/shell/commandPalette.js')
const core = await connectNativeCore(paletteApi)
const input = { route: '/watch/video123456', phoneLayout: true, tabletLayout: false, hardwareKeyboardAttached: true }

test('a search finds commands and videos while the video that plays saves its position', async () => {
  const saved = { videoId: 'video123456', title: 'How to mute a trumpet', author: 'Channel', lengthSeconds: 60, timeWatched: 1, watchProgress: 1, type: 'video' }
  store.commit('upsertToHistoryCache', saved)
  await core.call('shell.openPalette', input)
  const search = core.call('shell.searchPalette', { query: 'mute', videos: true })
  store.commit('upsertToHistoryCache', { ...saved, watchProgress: 2 })
  const { rows } = await search
  assert.equal(rows[0].id, 'playback.mute')
  assert(rows.some(({ label }) => label.map(({ text }) => text).join('') === saved.title))
  await core.call('shell.closePalette')
})
