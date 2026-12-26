import assert from 'node:assert/strict'
import test from 'node:test'
import { ref } from 'vue'

import { runPlayerComposables } from '../helpers/player-composables.mjs'

async function createLoad () {
  let releaseCaption
  const calls = []
  const player = {
    isLive: () => false,
    getAudioTracks: () => [],
    getTextTracks: () => { calls.push('getTextTracks'); return [] },
  }
  const releases = []
  const context = await runPlayerComposables(['useCaptionTracks', 'usePlaybackSource'], {
    video: ref({ paused: true, duration: 30, videoWidth: 0, videoHeight: 0 }),
    hasLoaded: ref(false),
    videoLayoutReady: ref(false),
    isLive: ref(false),
    hasMultipleAudioTracks: ref(false),
    props: { shortsPlayer: false, format: 'dash', captions: [{ url: 'https://example.com/en.vtt' }], chapters: [], storyboardSrc: null },
    player,
    HTMLElement: class {},
    addCaptionTrack: () => new Promise(resolve => { releaseCaption = resolve; releases.push(resolve) }),
    loadChapterThumbnails() { calls.push('loadChapterThumbnails') },
  })
  return { context, player, calls, start: () => context.handleLoaded(), releaseCaption: () => releaseCaption(), releases }
}

test('finishes player setup once the caption tracks are in', async () => {
  const load = await createLoad()
  const loading = load.start()
  load.releaseCaption()
  await loading
  assert.deepEqual(load.calls, ['loadChapterThumbnails', 'getTextTracks'])
})

test('stops player setup when teardown began while caption tracks were loading', async () => {
  const load = await createLoad()
  const loading = load.start()
  // destroyPlayer() clears hasLoaded synchronously and nulls the player only
  // after its own awaits, so the player object is still there at this point.
  load.context.hasLoaded.value = false
  load.releaseCaption()
  await loading
  assert.deepEqual(load.calls, [], 'a player being destroyed must not be touched')
})

test('stops player setup when the player was replaced while caption tracks were loading', async () => {
  const load = await createLoad()
  const loading = load.start()
  load.context.player = { ...load.player }
  load.releaseCaption()
  await loading
  assert.deepEqual(load.calls, [], 'a newer player instance owns its own loaded handling')
})

test('only the latest load on the same player finishes setup', async () => {
  const load = await createLoad()
  const first = load.start()
  const second = load.start()
  load.releases[0]()
  await first
  assert.deepEqual(load.calls, [], 'the superseded load must not restore captions or emit state')
  load.releases[1]()
  await second
  assert.deepEqual(load.calls, ['loadChapterThumbnails', 'getTextTracks'])
})

test('a caption the user picks while the tracks load is not replaced by the restored one', async () => {
  const load = await createLoad()
  const tracks = [{ id: 1, label: 'English', active: true }, { id: 2, label: 'movie.srt', active: false }]
  const selected = []
  Object.assign(load.player, {
    getTextTracks: () => tracks,
    getConfiguration: () => ({ preferredText: [] }),
    configure() {},
    selectTextTrack: track => selected.push(track?.label ?? null),
  })
  // A format switch restores the caption that was on before it
  load.context.restoreCaptionIndex = 0
  load.context.wrapTextTrackSelection()

  const loading = load.start()
  load.player.selectTextTrack(tracks[1])
  load.releaseCaption()
  await loading
  assert.deepEqual(selected, [null, 'movie.srt'])
})
