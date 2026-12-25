import assert from 'node:assert/strict'
import test from 'node:test'

import { getDefaultPlayerMenuControls } from '../../src/renderer/helpers/playerMenuControls.js'
import { DEFAULT_CONTROL_BAR_BUTTONS } from '../../src/renderer/helpers/controlBarButtons.js'
import { mountComponent } from '../helpers/mount-component.mjs'
import { runPlayerComposables } from '../helpers/player-composables.mjs'

async function controls(props, overflow = false, playerIsLive = props.isLive) {
  props = { captions: [], chapters: [], format: 'dash', playbackEngine: 'yt-dlp', manifestMimeType: 'application/dash+xml', ...props }
  const { bindings: { seekingIsPossible } } = await mountComponent('src/renderer/components/FtShakaVideoPlayer/FtShakaVideoPlayer.vue', {
    props,
    stand: { onMounted() {}, store: { getters: {} } },
    load: { shallow: true },
  })
  const player = await runPlayerComposables(['usePlayerPlaybackRate', 'usePlayerUiConfiguration'], {
    props,
    seekingIsPossible,
    isLive: { value: playerIsLive },
    localCaptions: { value: [] },
    onlyUseOverFlowMenu: { value: overflow },
    isMobilePlayer: () => false,
    store: {
      getters: {
        getControlBarButtons: DEFAULT_CONTROL_BAR_BUTTONS,
        getHiddenPlayerMenuControls: [],
        getPlayerMenuControls: getDefaultPlayerMenuControls(false),
        getUseQuickPlaybackSpeedBar: true,
      },
    },
  })
  return player.uiConfig.value
}

for (const [label, props, expected, overflow] of [
  ['DVR livestream or premiere', { isLive: true, isLiveDvrEnabled: true }, true, false],
  ['DVR livestream or premiere', { isLive: true, isLiveDvrEnabled: true }, true, true],
  ['HLS DVR without metadata', { isLive: true, manifestMimeType: 'application/x-mpegurl', manifestSrc: 'https://example.com/playlist_type/DVR/live.m3u8' }, true, false],
  ['live DASH without DVR metadata', { isLive: true }, false, false],
]) {
  test(`${label}: playback speed controls with overflow=${overflow}`, async () => {
    const config = await controls(props, overflow)
    assert.equal(config.overflowMenuButtons.includes('playback_rate'), expected)
    assert.equal(config.controlPanelElements.includes('ft_quick_playback_rate_bar'), expected && !overflow)
  })
}

test('Shaka-detected live playback without live metadata hides speed controls with overflow=false', async () => {
  const config = await controls({
    isLive: false,
    manifestMimeType: 'application/x-mpegurl',
    manifestSrc: 'https://example.com/live.m3u8',
  }, false, true)
  assert.equal(config.overflowMenuButtons.includes('playback_rate'), false)
  assert.equal(config.controlPanelElements.includes('ft_quick_playback_rate_bar'), false)
})
