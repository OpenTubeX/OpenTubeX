// The Apple TV app's core starts in a context that, like the app's JSContext,
// has only the ECMAScript built-ins. Shared code that starts to need another
// browser API while it loads would otherwise only fail on an Apple TV.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { createTvosCore } from '../../_scripts/tvosHarness.mjs'

const require = createRequire(import.meta.url)
const temporary = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'opentubex-tvos-core-'))

test.after(() => fs.rmSync(temporary, { recursive: true, force: true }))

/** @returns {Promise<string>} the core script */
async function buildCore() {
  process.env.NODE_ENV = 'production'
  process.env.TVOS_CORE_OUTPUT = path.join(temporary, 'dist')
  const { rspack } = require('@rspack/core')
  const config = require('../../_scripts/rspack.tvos.config.js')
  await new Promise((resolve, reject) => rspack(config).run((error, stats) => {
    if (error || stats?.hasErrors()) reject(error ?? new Error(stats?.toString({ all: false, errors: true })))
    else resolve(undefined)
  }))
  return path.join(temporary, 'dist', 'core.js')
}

test('starts the library and translates in a bare context, without the network', { timeout: 300_000 }, async () => {
  const bundle = await buildCore()
  const requests = []
  const { core, dispose } = createTvosCore({
    bundle,
    dataDirectory: path.join(temporary, 'data'),
    log: () => {},
    fetch: async (url) => {
      requests.push(String(url))
      throw new TypeError('offline')
    },
  })
  const call = (method, input = {}) => new Promise((resolve, reject) => {
    core.invoke(method, JSON.stringify(input), (error, result) => error ? reject(new Error(error)) : resolve(JSON.parse(result)))
  })
  try {
    assert.deepEqual(await call('start'), { locale: 'en-US' })
    const { messages } = await call('messages', { keys: ['Subscriptions.Subscriptions', 'Settings.Sync Settings.Last synced'] })
    assert.equal(messages['Subscriptions.Subscriptions'], 'Subscriptions')
    // Placeholders stay for the app to fill in.
    assert.equal(messages['Settings.Sync Settings.Last synced'], 'Last synced: {date}')
    assert.deepEqual((await call('profiles')).map(profile => profile.isActive), [true])
    assert.deepEqual(await call('subscriptions'), [])
    assert.deepEqual((await call('playlists')).map(playlist => playlist.id).sort(), ['favorites', 'watchLater'])

    // The library keeps its changes, which the app shows at once.
    await call('saveProgress', { video: { id: 'jNQXAC9IVRw', title: 'Video', lengthSeconds: 100 }, seconds: 30 })
    assert.deepEqual((await call('history')).map(video => [video.id, video.watchProgress]), [['jNQXAC9IVRw', 30]])
    assert.equal(await call('addToPlaylist', { playlistId: 'watchLater', video: { id: 'jNQXAC9IVRw', title: 'Video' } }), true)
    assert.deepEqual(await call('playlistsContaining', { videoId: 'jNQXAC9IVRw' }), ['watchLater'])
    assert.equal((await call('syncStatus')).configured, false)
    assert.deepEqual(requests, [])
  } finally {
    dispose()
  }
})
