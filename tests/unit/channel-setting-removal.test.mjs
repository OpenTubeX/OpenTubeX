import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { channelPreferences as preferenceApi } from '../helpers/channel-preferences.mjs'

test('removes each channel override, including false and zero, while preserving other channels', async () => {
  for (const [index, { type, valuesKey }] of preferenceApi.CHANNEL_PREFERENCE_TYPES.entries()) {
    const suffix = valuesKey[0].toUpperCase() + valuesKey.slice(1)
    const saved = JSON.stringify({ current: [1.5, '720', 'original', false, 0][index], other: 1 })
    const calls = []
    const store = {
      getters: { [`get${suffix}`]: saved },
      // The store applies edits to the saved value
      dispatch: async (action, edit) => calls.push([action, edit(saved)])
    }
    await preferenceApi.removeChannelPreference(store, 'current', type)
    assert.deepEqual(calls, [[`update${suffix}`, '{"other":1}']])
    assert.equal(store.getters[`get${suffix}`], saved)
    await preferenceApi.removeChannelPreference(store, '', type)
    await preferenceApi.removeChannelPreference(store, 'current', 'invalid')
    assert.equal(calls.length, 1)
  }
})

test('reads and saves a channel setting automatically only while channel settings and its auto-save are on', async () => {
  let saved = '{"channel":"720"}'
  const store = {
    getters: { getEnableChannelSettings: true, getAutoUpdateChannelVideoQualities: false, get getChannelVideoQualities() { return saved } },
    dispatch: async (action, edit) => { saved = edit(saved) }
  }
  assert.equal(preferenceApi.getSavedChannelPreference(store, 'channel', 'videoQuality'), '720')
  assert.equal(preferenceApi.getSavedChannelPreference(store, 'other', 'videoQuality'), undefined)

  // Only manual saves while auto-save is off
  preferenceApi.autoSaveChannelPreference(store, 'channel', 'videoQuality', '1080')
  await Promise.resolve()
  assert.equal(saved, '{"channel":"720"}')
  store.getters.getAutoUpdateChannelVideoQualities = true
  preferenceApi.autoSaveChannelPreference(store, 'channel', 'videoQuality', '1080')
  await Promise.resolve()
  assert.equal(saved, '{"channel":"1080"}')

  store.getters.getEnableChannelSettings = false
  assert.equal(preferenceApi.getSavedChannelPreference(store, 'channel', 'videoQuality'), undefined)
  preferenceApi.autoSaveChannelPreference(store, 'channel', 'videoQuality', '360')
  await Promise.resolve()
  assert.equal(saved, '{"channel":"1080"}')
})

const barSource = readFileSync(new URL('../../src/renderer/components/FtShakaVideoPlayer/player-components/QuickPlaybackRateBar.js', import.meta.url), 'utf8')
const { QuickPlaybackRateBar, setQuickPlaybackRateBarContext } = vm.runInNewContext(
  barSource.slice(barSource.indexOf('const quickPlaybackRateBarContexts')).replaceAll('export ', '') +
    '\n({ QuickPlaybackRateBar, setQuickPlaybackRateBarContext })',
  {
    shaka: { ui: { Element: class {} } },
    i18n: { global: { t: key => key } },
    h: (component, props) => ({ component, props }),
    render() {},
    Fragment: {},
    FtIcon: {},
    CustomEvent: class {
      constructor(type, { detail } = {}) {
        this.type = type
        this.detail = detail
      }
    }
  }
)

test('quick speed action switches between saving and removal as current and saved rates change', () => {
  let savedRate = 1.5
  let currentRate = 1.5
  const bar = Object.create(QuickPlaybackRateBar.prototype)
  bar.controls = {}
  bar.player = { getPlaybackRate: () => currentRate }
  bar.saveButton_ = { dataset: {}, classList: { add() {}, remove() {} } }
  bar.rateButtons_ = []
  setQuickPlaybackRateBarContext(bar.controls, {
    getSavedChannelPlaybackRate: () => savedRate,
    getCanSaveChannelPlaybackSpeed: () => true
  })
  bar.updateButtonStates_()
  assert.equal(bar.saveButton_.dataset.remove, 'true')
  assert.equal(bar.saveButton_.ariaLabel, 'Settings.Channel Settings.Forget Value')
  currentRate = 2
  bar.updateButtonStates_()
  assert.equal(bar.saveButton_.dataset.remove, 'false')
  assert.equal(bar.saveButton_.ariaLabel, 'Video.Save Channel Playback Speed')
  savedRate = null
  bar.updateButtonStates_()
  assert.equal(bar.saveButton_.dataset.remove, 'false')
})

test('removal leaves malformed collections and collections without the channel as saved', async () => {
  for (const saved of ['{invalid', 'null', '[]', '{}', '{"other":1.5}']) {
    const store = { dispatch: async (action, edit) => edit(saved) === saved }
    assert.equal(await preferenceApi.removeChannelPreference(store, 'current', 'playbackSpeed'), true, saved)
  }
})

test('edits apply to the saved collection, including entries this window does not show yet', async () => {
  let saved = '{"first":1,"second":1.5,"elsewhere":2,"unseen":3}'
  const store = {
    getters: { getChannelPlaybackSpeeds: '{"first":1,"second":1.5}' },
    async dispatch(action, edit) {
      saved = edit(saved)
      return true
    }
  }
  assert.equal(await preferenceApi.removeChannelPreference(store, 'first', 'playbackSpeed'), true)
  assert.equal(await preferenceApi.saveChannelPreference(store, 'third', 'playbackSpeed', 1.25), true)
  assert.equal(await preferenceApi.removeChannelPreference(store, 'second', 'playbackSpeed', speed => speed === 2), true)
  assert.equal(await preferenceApi.removeChannelPreference(store, 'unseen', 'playbackSpeed'), true)
  assert.deepEqual(JSON.parse(saved), { second: 1.5, elsewhere: 2, third: 1.25 })
})
