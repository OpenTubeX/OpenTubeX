import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DATA_SAVER_QUALITY,
  findSettingPreset,
  getDataSaverPresets,
  getFocusPresets,
  getSettingPresetChanges,
  queueSettingPresetApply,
} from '../../src/renderer/helpers/settingPresets.js'
import { BUFFER_PRESETS } from '../../src/renderer/helpers/player/buffering.js'

const defaults = {
  defaultQuality: '720',
  meteredNetworkQualityLimit: 'none',
  thumbnailPreviewMode: 'animated',
  hideRecommendedVideos: false,
  hideEndScreenRecommendations: false,
  hideRecommendationDetails: false,
  hideEndScreenAnnotations: false,
  hidePopularityGraph: false,
  hideChannelShorts: false,
  hideComments: false,
  hideLiveChat: false,
  hideLiveChatReplay: false,
  hideVideoLikesAndDislikes: false,
  hideVideoViews: false,
  hideChannelSubscriptions: false,
  hideSubscriptionsShorts: false,
  hideStartupSplash: false,
}

/** Applies changes like the settings store, and reads them back */
function settingsWith(values) {
  const settings = { ...defaults, thumbnailDataSaverMode: 'off', ...BUFFER_PRESETS.default, ...values }
  return {
    read: key => settings[key],
    apply: preset => getSettingPresetChanges(preset, key => settings[key]).forEach(([key, value]) => { settings[key] = value }),
  }
}

test('data saver levels round-trip and leave unrelated settings alone', () => {
  const presets = getDataSaverPresets(defaults, { supportsMeteredNetworks: true })
  const settings = settingsWith({})
  assert.equal(findSettingPreset(presets, settings.read), 'off')

  settings.apply(presets.always)
  assert.equal(findSettingPreset(presets, settings.read), 'always')
  assert.equal(settings.read('defaultQuality'), DATA_SAVER_QUALITY)
  assert.equal(settings.read('bufferAhead'), BUFFER_PRESETS.dataSaver.bufferAhead)
  assert.equal(settings.read('thumbnailPreviewMode'), 'off')

  settings.apply(presets.metered)
  assert.equal(findSettingPreset(presets, settings.read), 'metered')
  // Only what can follow the network type is limited.
  assert.equal(settings.read('defaultQuality'), defaults.defaultQuality)
  assert.equal(settings.read('meteredNetworkQualityLimit'), DATA_SAVER_QUALITY)

  settings.apply(presets.off)
  assert.equal(findSettingPreset(presets, settings.read), 'off')
  assert.equal(settings.read('thumbnailDataSaverMode'), 'off')
  assert.equal(settings.read('bufferAhead'), BUFFER_PRESETS.default.bufferAhead)
})

test('data saver offers no metered level where metered networks are unknown', () => {
  const presets = getDataSaverPresets(defaults, { supportsMeteredNetworks: false })
  assert.deepEqual(Object.keys(presets), ['off', 'always'])
  assert.ok(Object.values(presets).every(preset => !('meteredNetworkQualityLimit' in preset)))
})

test('changing one of the settings by hand makes the choice custom', () => {
  const presets = getDataSaverPresets(defaults, { supportsMeteredNetworks: false })
  const settings = settingsWith({ defaultQuality: '1080' })
  assert.equal(findSettingPreset(presets, settings.read), 'custom')
})

test('focus levels hide more with each level and show everything again when off', () => {
  const presets = getFocusPresets(defaults)
  const settings = settingsWith({ hidePlaylists: true, playNextVideo: true })
  assert.equal(findSettingPreset(presets, settings.read), 'off')

  settings.apply(presets.light)
  assert.equal(findSettingPreset(presets, settings.read), 'light')
  assert.equal(settings.read('hideRecommendedVideos'), true)
  // Like hiding recommendations by hand, this stops playing them next.
  assert.equal(settings.read('playNextVideo'), false)
  assert.equal(settings.read('hideComments'), false)

  settings.apply(presets.strict)
  assert.equal(findSettingPreset(presets, settings.read), 'strict')
  assert.equal(settings.read('hideComments'), true)

  settings.apply(presets.off)
  assert.equal(findSettingPreset(presets, settings.read), 'off')
  assert.equal(settings.read('hideRecommendedVideos'), false)
  // Switches outside the levels keep their own values.
  assert.equal(settings.read('hidePlaylists'), true)
})

test('a preset choice still queued when the profile changes is dropped', async () => {
  let profile = 'A'
  const writes = []
  let finishFirst
  const first = queueSettingPresetApply(() => new Promise((resolve) => {
    finishFirst = () => { writes.push(`strict in ${profile}`); resolve() }
  }), () => profile)
  const second = queueSettingPresetApply(async () => { writes.push(`light in ${profile}`) }, () => profile)
  await Promise.resolve()
  profile = 'B'
  finishFirst()
  await first
  await second
  assert.deepEqual(writes, ['strict in B'])

  await queueSettingPresetApply(async () => { writes.push(`off in ${profile}`) }, () => profile)
  assert.deepEqual(writes, ['strict in B', 'off in B'])
})
