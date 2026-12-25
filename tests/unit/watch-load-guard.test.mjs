import assert from 'node:assert/strict'
import test from 'node:test'
import { loadWatch } from '../helpers/watch.mjs'

const { methods: { captureLoad } } = await loadWatch()

test('a captured load turns stale when a dimension it captured changes, and only then', () => {
  const player = {}
  const view = {
    videoLoadGeneration: 3,
    videoId: 'video',
    tabRoute: { params: { id: 'video' } },
    playbackEngineSwitchGeneration: 0,
    playbackSourceKey: 0,
    formatSelectionGeneration: 0,
    $refs: { player },
    captureLoad,
    isCurrentVideoLoad (loadGeneration, videoId) {
      return loadGeneration === this.videoLoadGeneration && videoId === this.tabRoute.params.id
    },
  }
  // The first engine switch generation is 0, which must still be compared
  const engineSwitch = view.captureLoad({ engine: view.playbackEngineSwitchGeneration })
  const playerSource = view.captureLoad({ player: true, source: true })

  view.$refs.player = {}
  assert.equal(engineSwitch.isCurrent(), true)
  assert.equal(playerSource.isCurrent(), false)
  view.$refs.player = player

  view.playbackEngineSwitchGeneration++
  assert.equal(engineSwitch.isCurrent(), false)
  assert.equal(playerSource.isCurrent(), true)

  view.tabRoute.params.id = 'next'
  assert.equal(playerSource.isCurrent(), false)
})
