import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, reactive, ref } from 'vue'

import { runPlayerComposables } from '../helpers/player-composables.mjs'

test('SponsorBlock refresh waits for connectivity and pending votes', async () => {
  const props = { offline: true }
  const pendingVote = ref(null)
  let refreshes = 0
  const { refreshSponsorBlockInfo: refresh } = await runPlayerComposables(['useSponsorBlockPlayback'], {
    props,
    sponsorBlockVotePending: pendingVote,
    skippedSponsorBlockSegments: ref([]),
    setupSponsorBlock: async () => { refreshes++ },
  })
  await refresh()
  assert.equal(refreshes, 0)
  props.offline = false
  pendingVote.value = 'segment'
  await refresh()
  assert.equal(refreshes, 0)
  pendingVote.value = null
  await refresh()
  assert.equal(refreshes, 1)
})

test('offline warning stays hidden while seeking downloaded audio media', async () => {
  const props = reactive({ localFilePlayback: true, format: 'audio' })
  const isBuffering = ref(false)
  const mediaWaiting = ref(false)
  const { isOffline, showOfflineMessage: visible } = await runPlayerComposables(['useConnectionStatus'], {
    props,
    isBuffering,
    mediaWaiting,
    navigator: { onLine: false },
  })
  assert.equal(visible.value, false)
  isBuffering.value = true
  assert.equal(visible.value, false, 'local seeking must not show a network warning')
  props.localFilePlayback = false
  assert.equal(visible.value, true, 'online streams still warn while buffering offline')
  isOffline.value = false
  assert.equal(visible.value, false)
  isOffline.value = true
  isBuffering.value = false
  assert.equal(visible.value, false)
  mediaWaiting.value = true
  assert.equal(visible.value, true, 'Shaka stops reporting buffering after a failed stream, but the video still waits')
})

for (const [loaded, loading] of [[false, false], [true, false], [false, true]]) {
  test(`reconnecting SponsorBlock ${loaded ? 'reuses loaded segments and decisions' : loading ? 'keeps the pending request' : 'initializes missing segments'}`, async () => {
    let setups = 0
    let schedules = 0
    const restored = []
    const useSponsorBlock = ref(false)
    await runPlayerComposables(['useSponsorBlockPlayback', 'useSponsorBlockSegments'], {
      useSponsorBlock,
      sponsorBlockLoadedVideoId: loaded ? 'video' : null,
      sponsorBlockInfoLoading: ref(loading),
      props: { videoId: 'video', sponsorBlockAutoSkipDisabled: false },
      video: ref({ currentTime: 42, paused: true }),
      sponsorBlockSegments: [{}],
      sponsorSkips: ref({ seekBar: [] }),
      canSeek: () => true,
      syncPromptSponsorBlockSegments: time => restored.push(['prompt', time]),
      updateSponsorBlockHighlightState: time => restored.push(['highlight', time]),
      syncSponsorBlockMuteSegments: (time, enabled) => restored.push(['mute', time, enabled]),
      setupSponsorBlock: () => { setups++ },
      scheduleSponsorBlockSkip() { schedules++ },
    })
    useSponsorBlock.value = true
    await nextTick()
    assert.equal(setups, loaded || loading ? 0 : 1)
    assert.equal(schedules, loaded ? 1 : 0)
    assert.deepEqual(restored, loaded ? [['prompt', 42], ['highlight', 42], ['mute', 42, true]] : [])
  })
}

test('a stale SponsorBlock response cannot finish the current request for first', async () => {
  const requests = []
  const props = { videoId: 'first' }
  const harness = await runPlayerComposables(['useSponsorBlockSegments'], {
    props,
    resetSponsorBlockPlaybackState() {},
    emitSponsorBlockInfoState() {},
    getSponsorBlockSegments: () => new Promise(resolve => requests.push(resolve)),
    ui: null,
    player: null,
  })
  const loading = harness.sponsorBlockInfoLoading
  const first = harness.setupSponsorBlock()
  props.videoId = 'first'
  const second = harness.setupSponsorBlock()
  requests[0]({ segments: [], averageDuration: 0 })
  await first
  assert.equal(loading.value, true, 'the stale response must not finish the newer pending request')
  assert.equal(harness.sponsorBlockLoadedVideoId, null)
  requests[1]({ segments: [], averageDuration: 0 })
  await second
  assert.equal(loading.value, false)
  assert.equal(harness.sponsorBlockLoadedVideoId, 'first')
})

for (const [change, hasSegments] of [['none', false], ['none', true], ['video', false], ['generation', true]]) {
  test(`SponsorBlock refetch with ${hasSegments ? 'segments' : 'no segments'} handles ${change} change`, async () => {
    let respond
    const effects = []
    const originalSegments = []
    const info = ref(originalSegments)
    const props = { videoId: 'first' }
    const player = await runPlayerComposables(['useSponsorBlockPlayback', 'useSponsorBlockSegments'], {
      props,
      sponsorBlockRequestGeneration: 1,
      getSponsorBlockSegments: videoId => {
        assert.equal(videoId, 'first')
        return new Promise(resolve => { respond = resolve })
      },
      sponsorSkips: ref({ seekBar: ['sponsor'] }),
      ui: {},
      player: {},
      sponsorBlockInfoSegments: info,
      refreshSponsorBlockMarkers: () => effects.push('markers'),
      syncSponsorBlockPlaybackState: () => effects.push('sync'),
      scheduleSponsorBlockNotFoundRefetch: () => effects.push('retry'),
      emitSponsorBlockInfoState: () => effects.push('emit'),
    })
    const pending = player.sponsorBlockPlayback.refetchSponsorBlockSegmentsWhenNotFound()
    if (change === 'video') props.videoId = 'second'
    if (change === 'generation') player.sponsorBlockRequestGeneration++
    const segments = hasSegments ? [{ category: 'sponsor', actionType: 'skip' }] : []
    respond({ segments, averageDuration: 100 })
    await pending
    assert.deepEqual(effects, change === 'none' ? hasSegments ? ['markers', 'sync', 'emit'] : ['retry', 'emit'] : [])
    assert.deepEqual(info.value, change === 'none' && hasSegments ? segments : originalSegments)
  })
}

test('temporary offline cleanup preserves manual SponsorBlock mute decisions', async () => {
  const manuallyMuted = new Set(['manual'])
  const doNotMute = new Set(['unmuted'])
  const { clearSponsorBlockMuteSegments: clear } = await runPlayerComposables(['useSponsorBlockPlayback'], {
    manuallyMutedSponsorBlockSegments: manuallyMuted,
    sponsorBlockDoNotMuteSegments: doNotMute,
    skippedSponsorBlockSegments: ref([]),
  })
  clear(true)
  assert.equal(manuallyMuted.has('manual'), true)
  assert.equal(doNotMute.has('unmuted'), true)
  clear()
  assert.equal(manuallyMuted.size, 0)
  assert.equal(doNotMute.size, 0)
})
