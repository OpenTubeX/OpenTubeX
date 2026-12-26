import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, reactive, ref } from 'vue'

import { getDefaultPlayerMenuControls } from '../../src/renderer/helpers/playerMenuControls.js'
import { DEFAULT_CONTROL_BAR_BUTTONS } from '../../src/renderer/helpers/controlBarButtons.js'
import { runPlayerComposables } from '../helpers/player-composables.mjs'

async function setupPlayer({ theatrePossible = true, useSponsorBlock = true, ownControls = true } = {}) {
  const configureCalls = []
  const props = reactive({
    chapters: [],
    captions: [{ url: 'https://example.com/en.vtt' }],
    shortsPlayer: false,
    format: 'dash',
    externalUrl: '',
    liveChatAvailable: false,
    theatrePossible,
    autoplayPossible: true,
    canSkipPrevious: false,
    canSkipNext: false,
    playbackEngine: 'built-in',
  })
  const context = await runPlayerComposables(['usePlayerUiConfiguration'], {
    props,
    document: { pictureInPictureEnabled: false },
    store: { getters: { getControlBarButtons: DEFAULT_CONTROL_BAR_BUTTONS, getHiddenPlayerMenuControls: [], getPlayerMenuControls: getDefaultPlayerMenuControls(false) } },
    isLive: ref(false),
    localCaptions: ref([]),
    onlyUseOverFlowMenu: ref(false),
    displayVideoPlayButton: ref(true),
    hasMultipleAudioTracks: ref(false),
    seekingIsPossible: ref(true),
    useSponsorBlock: ref(useSponsorBlock),
    volumeBoostPossible: true,
    isMobilePlayer: () => false,
    container: ref(null),
    maxVideoPlaybackRate: ref(3),
    video: ref({ muted: false, volume: 1 }),
    hasLoaded: ref(false),
    hasOwnControls: () => ownControls,
    rebuildOwnControls: rebuild => rebuild(),
    showPlaybackRateControls: ref(true),
    ui: {
      configure(config) { configureCalls.push(config) },
      getControls: () => ({ dispatchEvent() {} }),
    },
    player: {},
    getFocusedControlPath: () => null,
    fadeInControls() {},
  })
  if (ownControls) context.configureUI(true)
  const registerControls = () => {
    ownControls = true
    context.configureUI(true)
  }
  return { context, props, configureCalls, registerControls }
}

async function load(context, { multipleAudioTracks = false } = {}) {
  // handleLoaded sets these synchronously before its first await.
  context.hasLoaded.value = true
  context.isLive.value = false
  context.hasMultipleAudioTracks.value = multipleAudioTracks
  await nextTick()
}

const chapters = [{ title: 'Intro', startSeconds: 0 }, { title: 'Main', startSeconds: 60 }]

test('chapters arriving before or after load do not rebuild the controls', async () => {
  const { context, props, configureCalls } = await setupPlayer()
  props.chapters = chapters
  await nextTick()
  await load(context)
  props.chapters = [...chapters, { title: 'Outro', startSeconds: 120 }]
  await nextTick()
  props.chapters = []
  await nextTick()

  assert.equal(configureCalls.length, 1, 'only the initial configure should rebuild the controls')
  assert.ok(configureCalls[0].controlPanelElements.includes('ft_chapters'))
})

test('the chapters control stays registered in the overflow-only layout', async () => {
  const { context, configureCalls } = await setupPlayer()
  context.onlyUseOverFlowMenu.value = true
  await load(context)
  assert.equal(configureCalls.length, 2)
  assert.ok(configureCalls[1].overflowMenuButtons.includes('ft_chapters'))
})

test('deferred and load-time reconfigures coalesce into one rebuild', async () => {
  const { context, props, configureCalls } = await setupPlayer()
  // A real layout change before the player has loaded is deferred.
  context.onlyUseOverFlowMenu.value = true
  props.chapters = chapters
  await nextTick()
  assert.equal(configureCalls.length, 1)
  assert.equal(context.pendingUiReconfigure, true)

  await load(context, { multipleAudioTracks: true })
  assert.equal(configureCalls.length, 2, 'loading should flush the pending change and the audio track label change together')
  assert.equal(configureCalls[1].trackLabelFormat, 3, 'Shaka\'s LABEL format')
  assert.equal(context.pendingUiReconfigure, false)
})

// DASH and audio start loading before the player registers its controls, and
// another player's would throw without their context, which took down the tab.
test('a change before the player registered its controls waits for them', async () => {
  const { context, configureCalls, registerControls } = await setupPlayer({ ownControls: false })
  await load(context)
  context.displayVideoPlayButton.value = false
  await nextTick()
  assert.equal(configureCalls.length, 0)
  registerControls()
  assert.equal(configureCalls.length, 1)
  assert.deepEqual(configureCalls[0].bigButtons, [])
})

test('an unchanged configuration does not rebuild the controls', async () => {
  // The theatre button condition still reads the chapter count here, so the
  // computed reruns, but its output stays the same while SponsorBlock is on.
  const { context, props, configureCalls } = await setupPlayer({ theatrePossible: false })
  await load(context)
  props.chapters = chapters
  // Toggling autoplay changes this, and the skip buttons hide themselves.
  props.canSkipNext = true
  await nextTick()
  assert.equal(configureCalls.length, 1)
})

test('a real configuration change after load still rebuilds once', async () => {
  const { context, configureCalls } = await setupPlayer()
  await load(context)
  context.displayVideoPlayButton.value = false
  await nextTick()
  assert.equal(configureCalls.length, 2)
  assert.deepEqual(configureCalls[1].bigButtons, [])
})
