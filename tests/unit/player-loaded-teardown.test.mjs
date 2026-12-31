import assert from 'node:assert/strict'
import test from 'node:test'
import { ref } from 'vue'

import { runPlayerComposables } from '../helpers/player-composables.mjs'

async function createLoad (props, scope) {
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
    props: { shortsPlayer: false, format: 'dash', captions: [{ url: 'https://example.com/en.vtt' }], captionTranslations: [], chapters: [], storyboardSrc: null, ...props },
    player,
    HTMLElement: class {},
    addCaptionTrack: () => new Promise(resolve => { releaseCaption = resolve; releases.push(resolve) }),
    loadChapterThumbnails() { calls.push('loadChapterThumbnails') },
    ...scope,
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
  const tracks = [{ id: 1, label: 'English', active: true }, { id: 2, label: 'movie.srt', active: false }]
  // A replacement player restores the caption that was on before it
  const load = await createLoad({ playerHandoffState: { caption: tracks[0] } })
  const selected = []
  Object.assign(load.player, {
    getTextTracks: () => tracks,
    getConfiguration: () => ({ preferredText: [] }),
    configure() {},
    selectTextTrack: track => selected.push(track?.label ?? null),
  })
  load.context.wrapTextTrackSelection()

  const loading = load.start()
  load.player.selectTextTrack(tracks[1])
  load.releaseCaption()
  await loading
  assert.deepEqual(selected, [null, 'movie.srt'])
})

for (const caption of [
  { id: '.de', label: 'German', language: 'de' },
  { id: '.en.fr', label: 'French (translated)', language: 'fr', isAutotranslated: true },
]) {
  test(`a replacement player shows the ${caption.label} captions again wherever their track is`, async () => {
    const english = { id: '.en', label: 'English', language: 'en' }
    const captions = [english, { id: '.de', label: 'German', language: 'de' }]
    const tracks = []
    const selected = []
    const load = await createLoad({ captions, captionTranslations: [{ id: '.en.fr', label: 'French (translated)', language: 'fr' }], playerHandoffState: { caption } })
    load.context.addCaptionTrack = async ({ label, language }) => {
      const track = { label, language, active: false }
      tracks.unshift(track)
      return track
    }
    Object.assign(load.player, { getTextTracks: () => tracks, selectTextTrack: track => selected.push(track.label) })
    await load.start()
    assert.deepEqual(selected, [caption.label])
  })
}

test('captions the viewer turned off stay off in the players that replace theirs', async () => {
  const selected = []
  const replace = async (playerHandoffState) => {
    const tracks = [{ id: 1, label: 'English', language: 'en', active: false }]
    const load = await createLoad({ playerHandoffState, captions: [{ url: 'https://example.com/en.vtt', label: 'English', language: 'en' }] }, { enableSubtitlesByDefault: ref(true), locale: ref('en') })
    Object.assign(load.player, {
      getTextTracks: () => tracks,
      getConfiguration: () => ({ preferredText: [] }),
      selectTextTrack: track => selected.push(track?.label ?? null),
    })
    load.context.wrapTextTrackSelection()
    const loading = load.start()
    load.releaseCaption()
    await loading
    return load
  }
  const { context, player } = await replace(null)
  assert.deepEqual(selected.splice(0), ['English'], 'subtitles are on by default')
  player.selectTextTrack(null)
  assert.deepEqual(selected.splice(0), [null])

  const replacement = await replace({ caption: null, captionsTurnedOff: context.getCaptionsTurnedOff() })
  await replace({ caption: null, captionsTurnedOff: replacement.context.getCaptionsTurnedOff() })
  assert.deepEqual(selected, [])
})
