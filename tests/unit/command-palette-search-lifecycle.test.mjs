import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick } from 'vue'
import * as palette from '../../src/renderer/helpers/commandPalette.js'
import * as videos from '../../src/renderer/helpers/commandPaletteVideos.js'
import { mountComponent } from '../helpers/mount-component.mjs'

async function setup(searchVideos = videos.searchLocalVideosAsync) {
  let searchWatcher
  const { props, bindings: state } = await mountComponent('src/renderer/components/FtCommandPalette/FtCommandPalette.vue', {
    props: { commands: [], videoSources: { history: [], playlists: [], downloads: {}, queue: [], sources: { history: 'History' }, group: 'Local videos' } },
    stand: {
      ...palette,
      ...videos,
      searchLocalVideosAsync: searchVideos,
      findIndexedVideos: async () => [],
      watch: (sources, callback, options) => {
        if (options?.immediate) searchWatcher = callback
      },
      store: { subscribe: () => () => {}, getters: { getActiveProfile: { subscriptions: [] } } },
      onMounted() {},
      document: {},
    },
    load: { shallow: true, optional: [...Object.keys(palette), ...Object.keys(videos)] },
  })
  return {
    state,
    setSources(sources) {
      props.videoSources = { ...props.videoSources, ...sources }
      return nextTick()
    },
    search(query) {
      let cleanup
      const result = searchWatcher([query, state.libraryVideos.value, state.savedVideos.value, 'en-US'], [], callback => { cleanup = callback })
      return { result, cancel: () => cleanup() }
    },
  }
}

test('a failed local-video scan clears loading and a later search still works', async () => {
  const f = await setup()
  // A damaged playlist record makes the real local-video iterator reject.
  await f.setSources({ playlists: [{ videos: null }] })
  const failed = f.search('north')
  assert.equal(f.state.searchPending.value, true)
  await assert.rejects(failed.result, /iterable/)
  assert.equal(f.state.searchPending.value, false)
  assert.equal(f.state.videoMatches.value.length, 0)

  await f.setSources({ playlists: [], history: [{ videoId: 'north', title: 'North journey' }] })
  await f.search('north').result
  assert.equal(f.state.searchPending.value, false)
  assert.equal(f.state.videoMatches.value[0].label, 'North journey')
})

for (const rejects of [false, true]) {
  test(`a cancelled scan cannot clear a newer search's loading state (rejects: ${rejects})`, async () => {
    const scans = []
    const f = await setup(() => new Promise((resolve, reject) => scans.push({ resolve, reject })))
    const older = f.search('old')
    const olderSettled = rejects ? assert.rejects(older.result, /scan failed/) : older.result
    older.cancel()
    const newer = f.search('new')
    if (rejects) scans[0].reject(new Error('scan failed'))
    else scans[0].resolve([{ label: 'Stale result' }])
    await olderSettled
    assert.equal(f.state.searchPending.value, true)
    assert.equal(f.state.videoMatches.value.length, 0)
    scans[1].resolve([{ label: 'Current result' }])
    await newer.result
    assert.equal(f.state.searchPending.value, false)
    assert.equal(f.state.videoMatches.value[0].label, 'Current result')
  })
}
