import assert from 'node:assert/strict'
import test from 'node:test'

import { DEFAULT_CONTROL_BAR_BUTTONS } from '../../src/renderer/helpers/controlBarButtons.js'
import { getDefaultPlayerMenuControls, withoutControlBarButtons } from '../../src/renderer/helpers/playerMenuControls.js'
import { mountComponent } from '../helpers/mount-component.mjs'
import { runPlayerComposables } from '../helpers/player-composables.mjs'

async function controls({ props = {}, seekingIsPossible = { value: true }, live = false, quickSpeedBar = false, overflow = false, controlBarButtons = DEFAULT_CONTROL_BAR_BUTTONS, hidden = [], menuOrder = getDefaultPlayerMenuControls(false), screenshot = false, mobile = false } = {}) {
  const player = await runPlayerComposables(['usePlayerPlaybackRate', 'usePlayerUiConfiguration'], {
    props: { captions: [], chapters: [], format: 'dash', autoplayPossible: true, theatrePossible: true, playbackEngine: 'yt-dlp', manifestMimeType: 'application/dash+xml', ...props },
    localCaptions: { value: [] },
    onlyUseOverFlowMenu: { value: overflow },
    seekingIsPossible,
    isLive: { value: live },
    isMobilePlayer: () => mobile,
    store: {
      getters: {
        getControlBarButtons: controlBarButtons,
        getEnableScreenshot: screenshot,
        getHiddenPlayerMenuControls: withoutControlBarButtons(hidden, controlBarButtons),
        getPlayerMenuControls: menuOrder,
        getUseQuickPlaybackSpeedBar: quickSpeedBar,
      },
    },
  })
  return player.uiConfig.value
}

const BAR_WITH_MENU_CONTROLS = ['quality', 'playbackRate', 'audioTracks', 'loop', ...DEFAULT_CONTROL_BAR_BUTTONS]

test('menu controls on the control bar leave the menu', async () => {
  const config = await controls({ controlBarButtons: BAR_WITH_MENU_CONTROLS })
  const bar = config.controlPanelElements
  assert.deepEqual(bar.slice(bar.indexOf('quality'), bar.indexOf('quality') + 4), ['quality', 'playback_rate', 'ft_audio_tracks', 'ft_loop'])
  for (const element of ['quality', 'playback_rate', 'ft_audio_tracks', 'ft_loop']) {
    assert.equal(config.overflowMenuButtons.includes(element), false, element)
  }
  assert.ok((await controls()).overflowMenuButtons.includes('ft_loop'))
})

test('the compact layout keeps control bar buttons in the menu', async () => {
  const config = await controls({ overflow: true, controlBarButtons: BAR_WITH_MENU_CONTROLS, hidden: ['quality', 'loop'] })
  for (const element of ['quality', 'playback_rate', 'ft_audio_tracks', 'ft_loop']) {
    assert.ok(config.overflowMenuButtons.includes(element), element)
    assert.equal(config.controlPanelElements.includes(element), false, element)
  }
})

test('the legacy format puts its own quality control on the control bar', async () => {
  const config = await controls({ props: { format: 'legacy' }, controlBarButtons: BAR_WITH_MENU_CONTROLS })
  assert.ok(config.controlPanelElements.includes('ft_legacy_quality'))
  assert.equal(config.overflowMenuButtons.includes('ft_legacy_quality'), false)
})

test('hidden controls leave the player', async () => {
  const config = await controls({
    controlBarButtons: ['menu', 'fullscreen'],
    hidden: ['quality', 'playbackRate', 'captions', 'audioTracks', 'sleepTimer', 'autoplay', 'chapters', 'ambientMode', 'loop', 'pictureInPicture', 'theatreMode', 'fullWindow'],
  })
  const elements = [...config.overflowMenuButtons, ...config.controlPanelElements]
  for (const element of [
    'quality', 'playback_rate', 'captions', 'ft_caption_toggle', 'ft_audio_tracks', 'ft_sleep_timer', 'ft_autoplay_toggle', 'ft_chapters',
    'ft_ambient_mode', 'ft_loop', 'ft_picture_in_picture', 'ft_theatre_mode', 'ft_full_window',
  ]) {
    assert.equal(elements.includes(element), false, element)
  }
})

test('the caption toggle on the control bar keeps the caption menu', async () => {
  const config = await controls({ hidden: ['captions'] })
  assert.ok(config.controlPanelElements.includes('ft_caption_toggle'))
  assert.ok(config.overflowMenuButtons.includes('captions'))
})

test('controls on the control bar cannot be hidden', async () => {
  const config = await controls({ overflow: true, hidden: ['pictureInPicture', 'autoplay'] })
  assert.ok(config.overflowMenuButtons.includes('ft_picture_in_picture'))
  assert.ok(config.overflowMenuButtons.includes('ft_autoplay_toggle'))
})

test('the screenshot button follows its placement while screenshots are enabled', async () => {
  const onBar = await controls({ screenshot: true })
  assert.equal(onBar.controlPanelElements.indexOf('ft_screenshot'), onBar.controlPanelElements.indexOf('ft_autoplay_toggle') - 1)
  assert.equal(onBar.overflowMenuButtons.includes('ft_screenshot'), false)

  const inMenu = await controls({ screenshot: true, controlBarButtons: ['captions', 'menu', 'fullscreen'] })
  assert.equal(inMenu.controlPanelElements.includes('ft_screenshot'), false)
  assert.ok(inMenu.overflowMenuButtons.includes('ft_screenshot'))

  for (const overflow of [false, true]) {
    const disabled = await controls({ overflow })
    assert.equal([...disabled.controlPanelElements, ...disabled.overflowMenuButtons].includes('ft_screenshot'), false)
  }
})

test('the chapters button sits next to the time on the control bar and joins the menu otherwise', async () => {
  const onBar = await controls()
  assert.ok(onBar.controlPanelElements.indexOf('ft_chapters') < onBar.controlPanelElements.indexOf('spacer'))
  assert.equal(onBar.overflowMenuButtons.includes('ft_chapters'), false)

  const menuOrder = ['chapters', ...getDefaultPlayerMenuControls(false).filter(id => id !== 'chapters')]
  const inMenu = await controls({ controlBarButtons: DEFAULT_CONTROL_BAR_BUTTONS.filter(id => id !== 'chapters'), menuOrder })
  assert.equal(inMenu.controlPanelElements.includes('ft_chapters'), false)
  assert.equal(inMenu.overflowMenuButtons[0], 'ft_chapters')

  // The compact controls only show it in the menu.
  const compact = await controls({ overflow: true })
  assert.equal(compact.controlPanelElements.includes('ft_chapters'), false)
  assert.ok(compact.overflowMenuButtons.includes('ft_chapters'))
})

test('the compact controls of phones keep the chapters out of the menu', async () => {
  const config = await controls({ mobile: true, overflow: true, controlBarButtons: ['chapters', 'captions', 'pictureInPicture', 'menu', 'fullscreen'] })
  assert.ok(config.controlPanelElements.includes('ft_chapters'))
  assert.equal(config.overflowMenuButtons.includes('ft_chapters'), false)
  // A narrow phone control bar hides its picture in picture and caption
  // buttons, so the menu keeps both.
  assert.ok(config.controlPanelElements.includes('ft_picture_in_picture'))
  assert.ok(config.overflowMenuButtons.includes('ft_picture_in_picture'))
  assert.ok(config.overflowMenuButtons.includes('captions'))

  const removed = await controls({ mobile: true, overflow: true, controlBarButtons: ['captions', 'menu', 'fullscreen'] })
  assert.ok(removed.overflowMenuButtons.includes('ft_chapters'))
  assert.ok(removed.overflowMenuButtons.includes('ft_picture_in_picture'))
})

const HLS = 'application/x-mpegurl'
for (const [label, props, expected, overflow] of [
  ['DVR livestream or premiere', { isLive: true, isLiveDvrEnabled: true }, true, false],
  ['DVR livestream or premiere', { isLive: true, isLiveDvrEnabled: true }, true, true],
  ['HLS DVR without metadata', { isLive: true, manifestMimeType: HLS, manifestSrc: 'https://example.com/playlist_type/DVR/live.m3u8' }, true, false],
  ['live DASH without DVR metadata', { isLive: true }, false, false],
  ['Shaka-detected live playback without live metadata', { isLive: false, manifestMimeType: HLS, manifestSrc: 'https://example.com/live.m3u8' }, false, false],
]) {
  test(`${label}: playback speed controls with overflow=${overflow}`, async () => {
    const { bindings: { seekingIsPossible } } = await mountComponent('src/renderer/components/FtShakaVideoPlayer/FtShakaVideoPlayer.vue', {
      props: { captions: [], chapters: [], format: 'dash', playbackEngine: 'yt-dlp', manifestMimeType: 'application/dash+xml', ...props },
      stand: { onMounted() {}, store: { getters: {} } },
      load: { shallow: true },
    })
    const config = await controls({ props, seekingIsPossible, live: true, quickSpeedBar: true, overflow })
    assert.equal(config.overflowMenuButtons.includes('playback_rate'), expected)
    assert.equal(config.controlPanelElements.includes('ft_quick_playback_rate_bar'), expected && !overflow)
  })
}
