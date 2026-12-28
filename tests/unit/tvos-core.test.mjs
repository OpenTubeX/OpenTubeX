// The Apple TV app's core starts in a context that, like the app's JSContext,
// has only the ECMAScript built-ins. Shared code that starts to need another
// browser API while it loads would otherwise only fail on an Apple TV.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { createTvosCore } from '../../_scripts/tvos/harness.mjs'

const require = createRequire(import.meta.url)
const temporary = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'opentubex-tvos-core-'))

test.after(() => fs.rmSync(temporary, { recursive: true, force: true }))

/** @returns {Promise<string>} the core script */
async function buildCore() {
  process.env.NODE_ENV = 'production'
  // With the test API, see src/tvos/testing.js
  process.env.TVOS_CORE_TESTING = '1'
  process.env.TVOS_CORE_OUTPUT = path.join(temporary, 'dist')
  const { rspack } = require('@rspack/core')
  const config = require('../../_scripts/rspack/tvos.config.js')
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

    // A video closed right after it opened stays out of the history.
    await call('saveProgress', { video: { id: 'jNQXAC9IVRw', title: 'Video', lengthSeconds: 100 }, seconds: 2 })
    assert.deepEqual(await call('history'), [])
    // The library keeps its changes, which the app shows at once.
    await call('saveProgress', { video: { id: 'jNQXAC9IVRw', title: 'Video', lengthSeconds: 100 }, seconds: 30 })
    assert.deepEqual((await call('history')).map(video => [video.id, video.watchProgress]), [['jNQXAC9IVRw', 30]])
    // The synced setting decides which positions the app saves and shows.
    const saveAt = (seconds, periodic) => call('saveProgress', { video: { id: 'jNQXAC9IVRw', title: 'Video', lengthSeconds: 100 }, seconds, periodic })
    const shownProgress = async () => (await call('history'))[0].watchProgress
    await call('testUpdateSetting', { name: 'WatchedProgressSavingMode', value: 'semi-auto' })
    await saveAt(40, true)
    assert.equal(await shownProgress(), 30)
    await saveAt(45, false)
    assert.equal(await shownProgress(), 45)
    await call('testUpdateSetting', { name: 'WatchedProgressSavingMode', value: 'never' })
    await saveAt(50, false)
    assert.equal(await shownProgress(), undefined)
    await call('testUpdateSetting', { name: 'WatchedProgressSavingMode', value: 'auto' })
    assert.equal(await shownProgress(), 45)
    // The app reloads the lists that a synced setting changes.
    const events = []
    core.emit = name => events.push(name)
    for (const [name, value, event] of [
      ['WatchedProgressSavingMode', 'never', 'historyChanged'],
      ['WatchedProgressSavingMode', 'auto', 'historyChanged'],
      ['HideLiveStreams', true, 'feedChanged'],
      ['HideUpcomingPremieres', true, 'feedChanged'],
      ['ForbiddenTitles', '["spoiler"]', 'feedChanged'],
      ['VideosHidden', '[{"id":"jNQXAC9IVRw"}]', 'feedChanged'],
    ]) {
      events.length = 0
      await call('testUpdateSetting', { name, value })
      assert.ok(events.includes(event), name)
    }
    assert.equal(await call('addToPlaylist', { playlistId: 'watchLater', video: { id: 'jNQXAC9IVRw', title: 'Video' } }), true)
    assert.deepEqual(await call('playlistsContaining', { videoId: 'jNQXAC9IVRw' }), ['watchLater'])
    // A long playlist comes in pages, and a reload keeps the pages the app shows.
    for (let index = 0; index < 149; index++) {
      await call('addToPlaylist', { playlistId: 'watchLater', video: { id: `video${index}`, title: 'Video' } })
    }
    const { playlist, videos } = await call('userPlaylist', { id: 'watchLater' })
    const more = await call('userPlaylistMore', { continuation: videos.continuation })
    assert.deepEqual([playlist.videoCount, videos.items.length, more.items.length, more.continuation], [150, 100, 50, null])
    assert.equal(new Set([...videos.items, ...more.items].map(video => video.id)).size, 150)
    assert.equal((await call('userPlaylist', { id: 'watchLater', count: 150 })).videos.items.length, 150)
    // A playlist can hold a video twice, so the entry decides what goes, not the video.
    const [kept] = videos.items
    const removed = more.items.at(-1)
    await call('removeFromPlaylist', { playlistId: 'watchLater', videoId: kept.id, playlistItemId: removed.playlistItemId })
    const left = (await call('userPlaylist', { id: 'watchLater', count: 150 })).videos.items.map(video => video.id)
    assert.deepEqual([left.length, left.includes(kept.id), left.includes(removed.id)], [149, true, false])
    const sharedPage = (await call('userPlaylist', { id: 'watchLater' })).videos
    assert.equal((await call('syncStatus')).configured, false)

    // A profile that shares the data switches while a data scope action runs,
    // and reads go ahead.
    const shared = await call('testCreateProfile', { name: 'Shared', separate: false })
    const separate = await call('testCreateProfile', { name: 'Separate', separate: true })
    await call('testHoldScopedAction')
    await call('switchProfile', { id: shared })
    assert.deepEqual(await call('playlistsContaining', { videoId: 'jNQXAC9IVRw' }), ['watchLater'])

    // A switch to a separate profile waits for the action, and so do reads
    // that start meanwhile, such as those of the app's library events, which
    // would otherwise get the previous profile's playlists.
    let switched = false
    const switching = call('switchProfile', { id: separate }).then(() => { switched = true })
    await new Promise(resolve => setTimeout(resolve, 50))
    let read = false
    const reading = call('playlistsContaining', { videoId: 'jNQXAC9IVRw' }).then(result => {
      read = true
      return result
    })
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.equal(switched, false)
    assert.equal(read, false)
    await call('testReleaseScopedAction')
    assert.deepEqual(await reading, [])
    await switching
    // Nor does a list the previous profile left open continue.
    await assert.rejects(call('userPlaylistMore', { continuation: sharedPage.continuation }), /another profile/)
    assert.deepEqual(requests, [])
  } finally {
    dispose()
  }
})
