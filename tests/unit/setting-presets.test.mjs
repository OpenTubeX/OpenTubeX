import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DATA_SAVER_QUALITY,
  findSettingPreset,
  getDataSaverPresets,
  getDataSaving,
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
  hideSearchShorts: false,
  hideStartupSplash: false,
}

const equal = (_key, current, presetValue) => current === presetValue

function dataSaver(options) {
  return {
    presets: getDataSaverPresets(defaults, options),
    matches: (key, current, presetValue) => getDataSaving(key, current, options) === getDataSaving(key, presetValue, options),
  }
}

/** Applies changes like the settings store, and reads them back */
function settingsWith(values, matches = equal) {
  const settings = { ...defaults, thumbnailDataSaverMode: 'off', ...BUFFER_PRESETS.default, ...values }
  const read = key => settings[key]
  return {
    read,
    level: presets => findSettingPreset(presets, read, matches),
    apply: preset => getSettingPresetChanges(preset, read, matches).forEach(([key, value]) => { settings[key] = value }),
  }
}

test('data saver levels round-trip', () => {
  const { presets, matches } = dataSaver({ supportsMeteredNetworks: true })
  const settings = settingsWith({}, matches)
  assert.equal(settings.level(presets), 'off')

  settings.apply(presets.always)
  assert.equal(settings.level(presets), 'always')
  assert.equal(settings.read('defaultQuality'), DATA_SAVER_QUALITY)
  assert.equal(settings.read('bufferAhead'), BUFFER_PRESETS.dataSaver.bufferAhead)
  assert.equal(settings.read('thumbnailPreviewMode'), 'off')

  settings.apply(presets.metered)
  assert.equal(settings.level(presets), 'metered')
  // Only what can follow the network type is limited.
  assert.equal(settings.read('defaultQuality'), defaults.defaultQuality)
  assert.equal(settings.read('meteredNetworkQualityLimit'), DATA_SAVER_QUALITY)

  settings.apply(presets.always)
  assert.equal(settings.level(presets), 'always')

  settings.apply(presets.off)
  assert.equal(settings.level(presets), 'off')
  assert.equal(settings.read('meteredNetworkQualityLimit'), 'none')
  assert.equal(settings.read('thumbnailDataSaverMode'), 'off')
  assert.equal(settings.read('bufferAhead'), BUFFER_PRESETS.default.bufferAhead)
})

test('data saver lowers a metered limit that saves less than its own, and keeps a stricter one', () => {
  const { presets, matches } = dataSaver({ supportsMeteredNetworks: true })
  const settings = settingsWith({ meteredNetworkQualityLimit: '1080', thumbnailDataSaverMode: 'metered' }, matches)
  assert.equal(settings.level(presets), 'custom')
  settings.apply(presets.metered)
  assert.equal(settings.level(presets), 'metered')
  assert.equal(settings.read('meteredNetworkQualityLimit'), DATA_SAVER_QUALITY)

  const strict = settingsWith({ meteredNetworkQualityLimit: '240' }, matches)
  strict.apply(presets.metered)
  assert.equal(strict.read('meteredNetworkQualityLimit'), '240')

  const limited = settingsWith({ meteredNetworkQualityLimit: '1080' }, matches)
  limited.apply(presets.off)
  assert.equal(limited.read('meteredNetworkQualityLimit'), 'none')
})

test('data saver offers no metered level where metered networks are unknown', () => {
  const { presets, matches } = dataSaver({ supportsMeteredNetworks: false })
  assert.deepEqual(Object.keys(presets), ['off', 'always'])
  assert.ok(Object.values(presets).every(preset => !('meteredNetworkQualityLimit' in preset)))

  // Synced from a phone, where it does save data
  const settings = settingsWith({ thumbnailDataSaverMode: 'metered' }, matches)
  assert.equal(settings.level(presets), 'off')
  settings.apply(presets.off)
  assert.equal(settings.read('thumbnailDataSaverMode'), 'metered')
})

test('data saver is only custom while some of its settings save data, and turning it off keeps the others', () => {
  const { presets, matches } = dataSaver({ supportsMeteredNetworks: false })
  const chosen = { defaultQuality: '2160', ...BUFFER_PRESETS.smooth }
  assert.equal(settingsWith(chosen, matches).level(presets), 'off')
  assert.equal(settingsWith({ defaultQuality: 'auto' }, matches).level(presets), 'off')

  const settings = settingsWith({ ...chosen, thumbnailPreviewMode: 'off' }, matches)
  assert.equal(settings.level(presets), 'custom')
  settings.apply(presets.off)
  assert.equal(settings.level(presets), 'off')
  assert.equal(settings.read('thumbnailPreviewMode'), defaults.thumbnailPreviewMode)
  for (const [key, value] of Object.entries(chosen)) assert.equal(settings.read(key), value)

  // Choosing Always keeps what already saves more.
  const lowQuality = settingsWith({ defaultQuality: '240' }, matches)
  lowQuality.apply(presets.always)
  assert.equal(lowQuality.level(presets), 'always')
  assert.equal(lowQuality.read('defaultQuality'), '240')
})

test('focus levels hide more with each level and show everything again when off', () => {
  const presets = getFocusPresets(defaults)
  const settings = settingsWith({ hidePlaylists: true, playNextVideo: true })
  assert.equal(settings.level(presets), 'off')

  settings.apply(presets.light)
  assert.equal(settings.level(presets), 'light')
  assert.equal(settings.read('hideRecommendedVideos'), true)
  // Like hiding recommendations by hand, this stops playing them next.
  assert.equal(settings.read('playNextVideo'), false)
  assert.equal(settings.read('hideComments'), false)

  settings.apply(presets.strict)
  assert.equal(settings.level(presets), 'strict')
  assert.equal(settings.read('hideComments'), true)

  settings.apply(presets.off)
  assert.equal(settings.level(presets), 'off')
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
