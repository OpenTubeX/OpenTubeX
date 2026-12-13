import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

import { migrateStoredSettings } from '../../src/datastores/settingsMigrations.js'
import { DEFAULT_NAVIGATION_ITEMS } from '../../src/navigationItems.js'
import { DEFAULT_QUICK_SETTINGS } from '../../src/renderer/helpers/quickSettings.js'
import {
  migrateLegacySettings,
  migrateStoredAiVideoSummarySetting,
  migrateSyncServerUrl,
} from '../../src/renderer/helpers/settings-migrations.js'
import { migrateLegacySyncedSettings } from '../../src/renderer/helpers/sync-settings-conflict.js'
import * as seenMarkSettings from '../../src/subscriptionSeenMarkSettings.js'
import { memoryDatastore } from '../helpers/memory-datastore.mjs'

test('migrates an enabled legacy subscription progress notification preference', () => {
  assert.deepEqual(migrateLegacySettings({ showSubscriptionRefreshToast: true }), {
    showProgressBarToast: true,
  })
})

test('migrates the legacy subscription progress notification preference', () => {
  assert.deepEqual(migrateLegacySettings({ showSubscriptionRefreshToast: false }), {
    showProgressBarToast: false,
  })
})

test('prefers the current progress notification preference', () => {
  assert.deepEqual(migrateLegacySettings({
    showSubscriptionRefreshToast: false,
    showProgressBarToast: true,
  }), {
    showProgressBarToast: true,
  })
})

test('preserves the old live chat visibility choice for replays', () => {
  assert.deepEqual(migrateLegacySettings({ hideLiveChat: true }), {
    hideLiveChat: true,
    hideLiveChatReplay: true,
  })
})

test('prefers an explicit live chat replay visibility choice', () => {
  assert.deepEqual(migrateLegacySettings({
    hideLiveChat: true,
    hideLiveChatReplay: false,
  }), {
    hideLiveChat: true,
    hideLiveChatReplay: false,
  })
})

test('copies the former Auto Load Next Page choice to comments', () => {
  assert.deepEqual(migrateLegacySettings({ generalAutoLoadMorePaginatedItemsEnabled: false }), {
    generalAutoLoadMorePaginatedItemsEnabled: false,
    autoLoadComments: false,
  })
  assert.deepEqual(migrateLegacySettings({ generalAutoLoadMorePaginatedItemsEnabled: true }), {
    generalAutoLoadMorePaginatedItemsEnabled: true,
    autoLoadComments: true,
  })
})

test('prefers an explicit Auto Load Comments choice', () => {
  assert.deepEqual(migrateLegacySettings({
    generalAutoLoadMorePaginatedItemsEnabled: false,
    autoLoadComments: true,
  }), {
    generalAutoLoadMorePaginatedItemsEnabled: false,
    autoLoadComments: true,
  })
})

test('migrates the legacy vertical tab bar preference to the left layout', () => {
  assert.deepEqual(migrateLegacySettings({ useVerticalTabBar: true }), {
    tabBarPosition: 'left',
  })
})

test('prefers an explicit tab bar position over the legacy preference', () => {
  assert.deepEqual(migrateLegacySettings({
    useVerticalTabBar: true,
    tabBarPosition: 'right',
  }), {
    tabBarPosition: 'right',
  })
})

test('inverts the legacy Downloads placement preference', () => {
  assert.deepEqual(migrateLegacySettings({ moveDownloadsToQuickSettings: false }), {
    moveDownloadsToAppHeader: true,
  })
  assert.deepEqual(migrateLegacySettings({ moveDownloadsToQuickSettings: true }), {
    moveDownloadsToAppHeader: false,
  })
})

test('prefers the current Downloads placement preference', () => {
  assert.deepEqual(migrateLegacySettings({
    moveDownloadsToQuickSettings: false,
    moveDownloadsToAppHeader: false,
  }), {
    moveDownloadsToAppHeader: false,
  })
})

test('drops the removed per-channel enable switches and the automatic saving they disabled', () => {
  assert.deepEqual(migrateLegacySettings({
    rememberPlaybackSpeedPerChannel: true,
    autoUpdateChannelPlaybackSpeeds: true,
    rememberVideoQualityPerChannel: false,
    autoUpdateChannelVideoQualities: true,
    rememberSubtitlesStatePerChannel: true,
    rememberVolumePerChannel: false,
    autoUpdateChannelVolumes: false,
  }), {
    autoUpdateChannelPlaybackSpeeds: true,
    autoUpdateChannelVideoQualities: false,
    autoUpdateChannelVolumes: false,
  })
  // Exports without the former switches keep their automatic saving choice
  assert.deepEqual(migrateLegacySettings({ autoUpdateChannelVolumes: true }), { autoUpdateChannelVolumes: true })
})

test('turns off stored automatic saving that a disabled per-channel switch kept inactive', async () => {
  const settings = memoryDatastore('settings')
  await settings.insertAsync([
    { _id: 'rememberPlaybackSpeedPerChannel', value: false },
    { _id: 'autoUpdateChannelPlaybackSpeeds', value: true },
    { _id: 'rememberVideoQualityPerChannel', value: true },
    { _id: 'autoUpdateChannelVideoQualities', value: true },
    { _id: 'rememberVolumePerChannel', value: false },
    { _id: 'autoUpdateChannelSubtitlesStates', value: true },
  ])

  await migrateStoredSettings(settings)
  // A second run must not touch automatic saving that was turned on after the upgrade
  await migrateStoredSettings(settings)

  const stored = Object.fromEntries((await settings.findAsync({})).map(({ _id, value }) => [_id, value]))
  assert.deepEqual(stored, {
    autoUpdateChannelPlaybackSpeeds: false,
    autoUpdateChannelVideoQualities: true,
    autoUpdateChannelSubtitlesStates: true,
  })
})

test('skips string migrations for stored values of another type', async () => {
  const settings = memoryDatastore('settings')
  await settings.insertAsync([
    { _id: 'currentLocale', value: 123 },
    { _id: 'externalPlayerCustomArgs', value: null },
  ])

  await migrateStoredSettings(settings)

  const stored = Object.fromEntries((await settings.findAsync({})).map(({ _id, value }) => [_id, value]))
  assert.deepEqual(stored, { currentLocale: 123, externalPlayerCustomArgs: null })
})

test('migrates the legacy AI video summary visibility preference', () => {
  assert.deepEqual(migrateLegacySettings({ hideAiVideoSummaries: true }), {
    aiVideoSummaryMode: 'hide',
  })
  assert.deepEqual(migrateLegacySettings({ hideAiVideoSummaries: false }), {
    aiVideoSummaryMode: 'collapsed',
  })
})

test('prefers the current AI video summary mode', () => {
  assert.deepEqual(migrateLegacySettings({
    hideAiVideoSummaries: true,
    aiVideoSummaryMode: 'expanded',
  }), {
    aiVideoSummaryMode: 'expanded',
  })
})

const settingsSource = await readFile(new URL('../../src/renderer/store/modules/settings.js', import.meta.url), 'utf8')
const passwordUpdater = settingsSource.slice(settingsSource.indexOf('  updateSettingsPassword:'), settingsSource.indexOf('  grabUserSettings:'))

for (const failure of [null, 'hash', 'write']) {
  test(`password updater reports ${failure ?? 'success'} without committing a failed save`, async () => {
    const commits = []
    const errors = []
    const writes = []
    const actions = vm.runInNewContext(`({${passwordUpdater}})`, {
      hashPassword: async () => {
        if (failure === 'hash') throw new Error('hash failed')
        return 'hashed-password'
      },
      DBSettingHandlers: {
        upsert: async (key, value) => {
          if (failure === 'write') throw new Error('write failed')
          writes.push([key, value])
        }
      },
      console: { error: error => errors.push(error.message) },
    })
    const result = await actions.updateSettingsPassword({ commit: (...args) => commits.push(args) }, 'password')
    assert.equal(result, failure === null)
    assert.deepEqual(commits, failure === null ? [['setSettingsPassword', 'hashed-password']] : [])
    assert.deepEqual(writes, failure === null ? [['settingsPassword', 'hashed-password']] : [])
    assert.deepEqual(errors, failure ? [`${failure} failed`] : [])
  })
}

const { createDefaultSettings } = await import('../../src/settingsDefaults.js')
const summaryDefault = createDefaultSettings({ supportsLocalApi: true, isElectron: true }).aiVideoSummaryMode
const summaryEntriesStart = settingsSource.indexOf('      const legacyHideAiVideoSummariesEntry')
const summaryEntriesEnd = settingsSource.indexOf('      const legacyPlaybackSpeedSyncEntry', summaryEntriesStart)
const summaryStartupStart = settingsSource.indexOf('      if (legacyHideAiVideoSummariesEntry)')
const summaryStartupEnd = settingsSource.indexOf('      // Migrate the legacy auto Picture-in-Picture', summaryStartupStart)

for (const [name, initialSettings, expectedMode] of [
  ['installations without a saved summary preference', {}, 'hide'],
  ['legacy hidden summaries', { hideAiVideoSummaries: true }, 'hide'],
  ['legacy visible summaries', { hideAiVideoSummaries: false }, 'collapsed'],
  ...['hide', 'collapsed', 'expanded'].map(mode => [
    `explicit ${mode} summaries`, { aiVideoSummaryMode: mode }, mode,
  ]),
]) {
  test(`startup preserves AI summary mode for ${name} across restarts`, async () => {
    const stored = { ...initialSettings }
    for (let startup = 0; startup < 2; startup++) {
      const state = { aiVideoSummaryMode: stored.aiVideoSummaryMode ?? summaryDefault }
      await vm.runInNewContext(`(async () => {
        ${settingsSource.slice(summaryEntriesStart, summaryEntriesEnd)}
        ${settingsSource.slice(summaryStartupStart, summaryStartupEnd)}
      })()`, {
        state,
        userSettings: Object.entries(stored).map(([_id, value]) => ({ _id, value })),
        DBSettingHandlers: {
          upsert: async (key, value) => { stored[key] = value },
          delete: async key => { delete stored[key] },
        },
        commit: (key, value) => {
          assert.equal(key, 'setAiVideoSummaryMode')
          state.aiVideoSummaryMode = value
        },
        saveSettingEdit: (commit, id, save) => save(),
        migrateStoredAiVideoSummarySetting,
        console,
      })
      assert.equal(state.aiVideoSummaryMode, expectedMode)
      assert.equal(stored.aiVideoSummaryMode ?? summaryDefault, expectedMode)
      assert.equal(Object.hasOwn(stored, 'hideAiVideoSummaries'), false)
    }
  })
}

test('keeps the stored legacy AI summary preference when replacement persistence fails', async () => {
  let deletedLegacySetting = false

  await assert.rejects(migrateStoredAiVideoSummarySetting({
    legacyValue: false,
    hasCurrentSetting: false,
    saveCurrentSetting: async () => { throw new Error('write failed') },
    deleteLegacySetting: async () => { deletedLegacySetting = true },
  }), /write failed/)

  assert.equal(deletedLegacySetting, false)
})

test('removes the stored legacy AI summary preference after replacement persistence', async () => {
  let savedMode = null
  let deletedLegacySetting = false

  await migrateStoredAiVideoSummarySetting({
    legacyValue: false,
    hasCurrentSetting: false,
    saveCurrentSetting: async mode => { savedMode = mode },
    deleteLegacySetting: async () => { deletedLegacySetting = true },
  })

  assert.equal(savedMode, 'collapsed')
  assert.equal(deletedLegacySetting, true)
})

test('migrates navigation visibility switches to an ordered list', () => {
  assert.deepEqual(migrateLegacySettings({
    hideHome: true,
    hidePlaylists: false,
    hidePopularVideos: true,
    hideTrendingVideos: false,
  }), {
    hidePlaylists: false,
    navigationItems: [
      'subscriptions',
      'userplaylists',
      'history',
      'subscribedchannels',
      'trending',
      'stats',
      'twitch',
      'notes',
    ],
  })
})

test('prefers current navigation items over former visibility switches', () => {
  assert.deepEqual(migrateLegacySettings({
    navigationItems: ['history'],
    hideHome: false,
  }), {
    navigationItems: ['history'],
  })
})

test('keeps Hide Playlists because it also controls playlist actions', () => {
  assert.deepEqual(migrateLegacySettings({
    hidePlaylists: true,
  }), {
    hidePlaylists: true,
    navigationItems: DEFAULT_NAVIGATION_ITEMS.filter(id => id !== 'userplaylists'),
  })
})

test('migrates only the old public sync server URL', () => {
  for (const value of ['https://sync.d3sox.me', 'https://sync.d3sox.me/', 'https://SYNC.D3SOX.ME:443/']) {
    assert.equal(migrateSyncServerUrl(value), 'https://sync.opentubex.org')
  }
  for (const value of [
    'https://sync.opentubex.org', 'https://sync.libretube.dev',
    'https://sync.d3sox.me/custom', 'https://sync.d3sox.me:8443',
    'https://sync.d3sox.me.example.org', 'https://sync.d3sox.me?custom=1',
    'https://user:password@sync.d3sox.me', '', null,
  ]) {
    assert.equal(migrateSyncServerUrl(value), value)
  }
})

test('startup persists the new sync URL and retries after a failed write without clearing the session', async () => {
  const source = await readFile(new URL('../../src/renderer/store/modules/settings.js', import.meta.url), 'utf8')
  const start = source.indexOf('      for (const { _id, value } of userSettings)')
  const end = source.indexOf('      const hasNavigationItems', start)
  assert.ok(start >= 0 && end > start)
  const stored = {
    syncServerUrl: 'https://sync.d3sox.me',
    syncServerToken: 'existing-token',
    syncServerPrivacyKey: 'existing-key',
    syncServerDeviceId: 'existing-device',
  }
  let failWrite = true
  let writes = 0
  const run = async () => {
    const loaded = {}
    await vm.runInNewContext(`(async () => { ${source.slice(start, end)} })()`, {
      userSettings: Object.entries(stored).map(([_id, value]) => ({ _id, value })),
      mutationIds: Object.keys(stored),
      defaultMutationId: key => key,
      settingsWithSideEffects: [],
      migrateSyncServerUrl,
      shownSeenMarksSetting: seenMarkSettings.shownSeenMarksSetting,
      getDataScope: () => null,
      DBSettingHandlers: {
        async upsert(key, value) {
          writes++
          if (failWrite) throw new Error('write failed')
          stored[key] = value
        },
      },
      commit: (key, value) => { loaded[key] = value },
      console: { error() {} },
    })
    assert.deepEqual(loaded, stored)
    return loaded
  }
  assert.equal((await run()).syncServerUrl, 'https://sync.d3sox.me')
  failWrite = false
  assert.equal((await run()).syncServerUrl, 'https://sync.opentubex.org')
  assert.equal((await run()).syncServerUrl, 'https://sync.opentubex.org')
  assert.equal(writes, 2)
  assert.equal(stored.syncServerToken, 'existing-token')
  assert.equal(stored.syncServerPrivacyKey, 'existing-key')
  assert.equal(stored.syncServerDeviceId, 'existing-device')
})

test('settings migrations read every legacy key in one query', async () => {
  const settings = memoryDatastore('settings')
  await settings.insertAsync([
    { _id: 'currentLocale', value: 'en_GB' },
    { _id: 'externalPlayerCustomArgs', value: '--a;--b' },
    { _id: 'defaultTheatreMode', value: true },
    { _id: 'saveWatchedProgress', value: false },
    { _id: 'screenshotAskPath', value: true },
  ])
  let reads = 0
  for (const method of ['findAsync', 'findOneAsync']) {
    const original = settings[method].bind(settings)
    settings[method] = (...args) => { reads++; return original(...args) }
  }

  await migrateStoredSettings(settings)

  assert.equal(reads, 1)
  delete settings.findAsync
  const stored = Object.fromEntries((await settings.findAsync({})).map(({ _id, value }) => [_id, value]))
  assert.deepEqual(stored, {
    currentLocale: 'en-GB',
    externalPlayerCustomArgs: '["--a","--b"]',
    defaultViewingMode: 'theatre',
    watchedProgressSavingMode: 'never',
    screenshotMode: 'prompt_folder',
  })
})

test('resets saved Quick Settings that still match the former defaults', async () => {
  const formerDefaults = ['baseTheme', 'mainColor', 'uiScale', 'thumbnailSize', 'defaultQuality', 'playNextVideo',
    'enableSubtitlesByDefault', 'listType', 'playlistViewType', 'hideRecommendedVideos', 'hideComments',
    'currentLocale', 'region']
  const customized = formerDefaults.slice(0, -1)
  for (const [value, expected] of [[formerDefaults, undefined], [customized, customized]]) {
    const settings = memoryDatastore('settings')
    await settings.insertAsync({ _id: 'quickSettings', value })

    await migrateStoredSettings(settings)

    assert.deepEqual((await settings.findOneAsync({ _id: 'quickSettings' }))?.value, expected)
  }

  assert.deepEqual(migrateLegacySettings({ quickSettings: formerDefaults }), { quickSettings: [...DEFAULT_QUICK_SETTINGS] })
  assert.deepEqual(migrateLegacySettings({ quickSettings: customized }), { quickSettings: customized })
})

test('migrates the stored Hide Video Description switch to the Video descriptions select', async () => {
  for (const [initial, expected] of [
    [
      [
        { _id: 'hideVideoDescription', value: true },
        { _id: 'quickSettings', value: ['hideComments', 'hideVideoDescription'] },
        { _id: 'syncServerSettingsExcluded', value: ['hideVideoDescription'] },
      ],
      {
        videoDescriptionMode: 'hide',
        quickSettings: ['hideComments', 'videoDescriptionMode'],
        syncServerSettingsExcluded: ['videoDescriptionMode'],
      },
    ],
    [[{ _id: 'hideVideoDescription', value: false }], {}],
    [
      [{ _id: 'hideVideoDescription', value: true }, { _id: 'videoDescriptionMode', value: 'expanded' }],
      { videoDescriptionMode: 'expanded' },
    ],
  ]) {
    const settings = memoryDatastore('settings')
    await settings.insertAsync(initial)

    await migrateStoredSettings(settings)
    await migrateStoredSettings(settings)

    const stored = Object.fromEntries((await settings.findAsync({})).map(({ _id, value }) => [_id, value]))
    assert.deepEqual(stored, expected)
  }
})

test('migrates an imported Hide Video Description switch to the Video descriptions select', () => {
  assert.deepEqual(migrateLegacySettings({ hideVideoDescription: true }), { videoDescriptionMode: 'hide' })
  assert.deepEqual(migrateLegacySettings({ hideVideoDescription: false }), { videoDescriptionMode: 'collapsed' })
  assert.deepEqual(
    migrateLegacySettings({ hideVideoDescription: true, videoDescriptionMode: 'expanded' }),
    { videoDescriptionMode: 'expanded' }
  )
  assert.deepEqual(
    migrateLegacySettings({ quickSettings: ['hideVideoDescription', 'videoDescriptionMode', 'hideComments'] }),
    { quickSettings: ['videoDescriptionMode', 'hideComments'] }
  )
})

test('migrates Hold to Double Playback Speed to the Hold to Speed Up multiplier', async () => {
  for (const [initial, expected] of [
    [
      [
        { _id: 'holdToDoublePlaybackSpeed', value: false },
        { _id: 'quickSettings', value: ['holdToDoublePlaybackSpeed', 'hideComments'] },
      ],
      { holdPlaybackRateMultiplier: 0, quickSettings: ['holdPlaybackRateMultiplier', 'hideComments'] },
    ],
    // On was the default, which the multiplier's default keeps.
    [[{ _id: 'holdToDoublePlaybackSpeed', value: true }], {}],
    [
      [{ _id: 'holdToDoublePlaybackSpeed', value: false }, { _id: 'holdPlaybackRateMultiplier', value: 3 }],
      { holdPlaybackRateMultiplier: 3 },
    ],
  ]) {
    const settings = memoryDatastore('settings')
    await settings.insertAsync(initial)

    await migrateStoredSettings(settings)
    await migrateStoredSettings(settings)

    const stored = Object.fromEntries((await settings.findAsync({})).map(({ _id, value }) => [_id, value]))
    assert.deepEqual(stored, expected)
  }

  assert.deepEqual(migrateLegacySettings({ holdToDoublePlaybackSpeed: false }), { holdPlaybackRateMultiplier: 0 })
  assert.deepEqual(migrateLegacySettings({ holdToDoublePlaybackSpeed: true }), { holdPlaybackRateMultiplier: 2 })
})

test('keeps thumbnail previews disabled across upgrades and imports without opting into video playback', async () => {
  const settings = memoryDatastore('settings')
  const times = { showThumbnailPreviews: 10, 'profileSettings-636172/showThumbnailPreviews': 20 }
  await settings.insertAsync([
    { _id: 'showThumbnailPreviews', value: false },
    { _id: 'quickSettings', value: ['showThumbnailPreviews', 'hideComments'] },
    { _id: 'syncServerSettingUpdatedAt', value: times },
  ])
  await migrateStoredSettings(settings)
  await settings.insertAsync({ _id: 'showThumbnailPreviews', value: true })
  await migrateStoredSettings(settings)
  const stored = Object.fromEntries((await settings.findAsync({})).map(({ _id, value }) => [_id, value]))
  assert.deepEqual(stored, {
    thumbnailPreviewMode: 'off',
    quickSettings: ['thumbnailPreviewMode', 'hideComments'],
    syncServerSettingUpdatedAt: { ...times, thumbnailPreviewMode: 10, 'profileSettings-636172/thumbnailPreviewMode': 20 },
  })
  assert.deepEqual(migrateLegacySettings({ showThumbnailPreviews: true }), { thumbnailPreviewMode: 'animated' })
  assert.deepEqual(migrateLegacySettings({ showThumbnailPreviews: false }), { thumbnailPreviewMode: 'off' })
  assert.deepEqual(migrateLegacySettings({ showThumbnailPreviews: false, thumbnailPreviewMode: 'video' }), { thumbnailPreviewMode: 'video' })
})

test('migrates the Data Saver Thumbnails switch to its mode select', async () => {
  for (const [initial, expected] of [
    [
      [
        { _id: 'thumbnailDataSaver', value: true },
        { _id: 'quickSettings', value: ['thumbnailDataSaver', 'hideComments'] },
      ],
      { thumbnailDataSaverMode: 'always', quickSettings: ['thumbnailDataSaverMode', 'hideComments'] },
    ],
    // Off was the default, which the mode's default keeps.
    [[{ _id: 'thumbnailDataSaver', value: false }], {}],
    [
      [{ _id: 'thumbnailDataSaver', value: true }, { _id: 'thumbnailDataSaverMode', value: 'metered' }],
      { thumbnailDataSaverMode: 'metered' },
    ],
  ]) {
    const settings = memoryDatastore('settings')
    await settings.insertAsync(initial)

    await migrateStoredSettings(settings)
    await migrateStoredSettings(settings)

    const stored = Object.fromEntries((await settings.findAsync({})).map(({ _id, value }) => [_id, value]))
    assert.deepEqual(stored, expected)
  }

  assert.deepEqual(migrateLegacySettings({ thumbnailDataSaver: true }), { thumbnailDataSaverMode: 'always' })
  assert.deepEqual(migrateLegacySettings({ thumbnailDataSaver: false }), { thumbnailDataSaverMode: 'off' })
})

test('migrates the Compact Tab Labels switch to the Navigation Bar Labels select', async () => {
  for (const [initial, expected] of [
    [
      [
        { _id: 'compactNavigationLabels', value: true },
        { _id: 'syncServerSettingUpdatedAt', value: { compactNavigationLabels: 10 } },
      ],
      { navigationBarLabels: 'none', syncServerSettingUpdatedAt: { compactNavigationLabels: 10, navigationBarLabels: 10 } },
    ],
    // Showing every label was the default, which the select's default keeps.
    [[{ _id: 'compactNavigationLabels', value: false }], {}],
    [
      [{ _id: 'compactNavigationLabels', value: true }, { _id: 'navigationBarLabels', value: 'active' }],
      { navigationBarLabels: 'active' },
    ],
  ]) {
    const settings = memoryDatastore('settings')
    await settings.insertAsync(initial)

    await migrateStoredSettings(settings)
    await migrateStoredSettings(settings)

    const stored = Object.fromEntries((await settings.findAsync({})).map(({ _id, value }) => [_id, value]))
    assert.deepEqual(stored, expected)
  }

  assert.deepEqual(migrateLegacySettings({ compactNavigationLabels: true }), { navigationBarLabels: 'none' })
  assert.deepEqual(migrateLegacySettings({ compactNavigationLabels: false }), { navigationBarLabels: 'all' })
  assert.deepEqual(migrateLegacySettings({ compactNavigationLabels: true, navigationBarLabels: 'active' }), { navigationBarLabels: 'active' })

  // Devices on older versions keep syncing the switch.
  const legacy = { key: 'compactNavigationLabels', value: true, updatedAt: 10 }
  assert.deepEqual(migrateLegacySyncedSettings({ compactNavigationLabels: legacy }).navigationBarLabels,
    { key: 'navigationBarLabels', value: 'none', updatedAt: 10 })
  const current = { key: 'navigationBarLabels', value: 'active', updatedAt: 5 }
  assert.equal(migrateLegacySyncedSettings({ compactNavigationLabels: legacy, navigationBarLabels: current }).navigationBarLabels, current)
})

test('migrates the former scroll player settings to the Keep the Player Visible switch', async () => {
  for (const [initial, expected] of [
    [
      [
        { _id: 'scrollMiniPlayerOnAllTabs', value: true },
        { _id: 'scrollPlayerMode', value: 'off' },
        { _id: 'quickSettings', value: ['scrollPlayerMode', 'hideComments'] },
      ],
      { keepPlayerVisibleOnScroll: false, quickSettings: ['keepPlayerVisibleOnScroll', 'hideComments'] },
    ],
    [[{ _id: 'scrollMiniPlayerEnabled', value: false }], { keepPlayerVisibleOnScroll: false }],
    // Startup maps the older Picture-in-Picture mode only while the switch is not saved.
    [[{ _id: 'scrollPlayerMode', value: 'mini' }], { keepPlayerVisibleOnScroll: true }],
    [
      [{ _id: 'scrollMiniPlayerEnabled', value: false }, { _id: 'scrollPlayerMode', value: 'pin' }],
      { keepPlayerVisibleOnScroll: true },
    ],
  ]) {
    const settings = memoryDatastore('settings')
    await settings.insertAsync(initial)

    await migrateStoredSettings(settings)
    await migrateStoredSettings(settings)

    const stored = Object.fromEntries((await settings.findAsync({})).map(({ _id, value }) => [_id, value]))
    assert.deepEqual(stored, expected)
  }

  assert.deepEqual(
    migrateLegacySettings({ scrollMiniPlayerEnabled: true, scrollMiniPlayerOnAllTabs: true, scrollPlayerMode: 'off' }),
    { keepPlayerVisibleOnScroll: false }
  )
  assert.deepEqual(migrateLegacySettings({ scrollMiniPlayerEnabled: false }), { keepPlayerVisibleOnScroll: false })
})

test('migrates the Limit Titles to Two Lines switch to the Title Lines select', async () => {
  for (const [initial, expected] of [
    [
      [
        { _id: 'limitTitlesToTwoLines', value: false },
        { _id: 'syncServerSettingsExcluded', value: ['limitTitlesToTwoLines'] },
        { _id: 'syncServerSettingUpdatedAt', value: { limitTitlesToTwoLines: 20 } },
      ],
      {
        titleLineLimit: 0,
        syncServerSettingsExcluded: ['titleLineLimit'],
        syncServerSettingUpdatedAt: { limitTitlesToTwoLines: 20, titleLineLimit: 20 },
      },
    ],
    [[{ _id: 'limitTitlesToTwoLines', value: true }], { titleLineLimit: 2 }],
    [
      [
        { _id: 'limitTitlesToTwoLines', value: false },
        { _id: 'titleLineLimit', value: 3 },
        { _id: 'syncServerSettingUpdatedAt', value: { limitTitlesToTwoLines: 20, titleLineLimit: 30 } },
      ],
      { titleLineLimit: 3, syncServerSettingUpdatedAt: { limitTitlesToTwoLines: 20, titleLineLimit: 30 } },
    ],
  ]) {
    const settings = memoryDatastore('settings')
    await settings.insertAsync(initial)

    await migrateStoredSettings(settings)
    await migrateStoredSettings(settings)

    const stored = Object.fromEntries((await settings.findAsync({})).map(({ _id, value }) => [_id, value]))
    assert.deepEqual(stored, expected)
  }

  assert.deepEqual(migrateLegacySettings({ limitTitlesToTwoLines: false }), { titleLineLimit: 0 })
  assert.deepEqual(migrateLegacySettings({ limitTitlesToTwoLines: true }), { titleLineLimit: 2 })
  assert.deepEqual(migrateLegacySettings({ limitTitlesToTwoLines: false, titleLineLimit: 1 }), { titleLineLimit: 1 })
})

/**
 * Runs one of the startup migrations in `grabUserSettings`, from the line that
 * starts with `startComment` to the one that starts with `endComment`.
 * @param {string} startComment
 * @param {string} endComment
 * @param {string} settingId the list setting it updates
 * @param {Record<string, unknown>} constants the constants it reads
 */
function startupMigration(startComment, endComment, settingId, constants) {
  const start = settingsSource.indexOf(`      ${startComment}`)
  const source = settingsSource.slice(start, settingsSource.indexOf(`      ${endComment}`, start))
  /**
   * @param {Record<string, unknown>} stored
   * @param {boolean} saves whether saving the list succeeds
   */
  return async (stored, saves = true) => {
    const dispatches = []
    await vm.runInNewContext(`(async () => {
      ${source}
    })()`, {
      ...constants,
      userSettings: Object.entries(stored).map(([_id, value]) => ({ _id, value })),
      dispatch: async (action, value) => {
        dispatches.push([action, value])
        if (saves) stored[settingId] = value
        return saves
      },
      DBSettingHandlers: { upsert: async (key, value) => { stored[key] = value } },
      console: { error() {} },
    })
    // Arrays from the script's context have another realm's prototype.
    return JSON.parse(JSON.stringify(dispatches))
  }
}

const migrateControlBar = startupMigration(
  '// The chapters and screenshot buttons used to sit',
  '// Existing logged-in sync users',
  'controlBarButtons',
  { CONTROL_BAR_BUTTONS_MIGRATION_SETTING: 'controlBarButtonsMigration' }
)

test('saved control bars keep the chapters and screenshot buttons once', async () => {
  const stored = { controlBarButtons: ['captions', 'menu', 'fullscreen'] }
  assert.deepEqual(await migrateControlBar(stored), [['updateControlBarButtons', ['chapters', 'screenshot', 'captions', 'menu', 'fullscreen']]])
  assert.equal(stored.controlBarButtonsMigration, true)
  // Later launches leave a control bar without them alone.
  stored.controlBarButtons = ['menu']
  assert.deepEqual(await migrateControlBar(stored), [])

  // Without a saved control bar, the defaults already have them.
  const fresh = {}
  assert.deepEqual(await migrateControlBar(fresh), [])
  assert.equal(fresh.controlBarButtonsMigration, true)
})

test('a failed control bar migration retries on the next launch', async () => {
  const stored = { controlBarButtons: ['menu'] }
  await migrateControlBar(stored, false)
  assert.equal(stored.controlBarButtonsMigration, undefined)
  await migrateControlBar(stored)
  assert.deepEqual([...stored.controlBarButtons], ['chapters', 'screenshot', 'menu'])
  assert.equal(stored.controlBarButtonsMigration, true)
})

const migrateNavigation = startupMigration(
  '// Navigation lists saved before a page joined',
  '// Playlists inherited the global size',
  'navigationItems',
  {
    NAVIGATION_TWITCH_MIGRATION_SETTING: 'navigationTwitchMigration',
    NAVIGATION_NOTES_MIGRATION_SETTING: 'navigationNotesMigration',
  }
)

test('saved navigation lists gain the Twitch and Notes pages once', async () => {
  const stored = { navigationItems: ['subscriptions', 'home', 'history'] }
  assert.deepEqual(await migrateNavigation(stored), [
    ['updateNavigationItems', ['subscriptions', 'home', 'history', 'twitch']],
    ['updateNavigationItems', ['subscriptions', 'home', 'history', 'twitch', 'notes']],
  ])
  assert.equal(stored.navigationTwitchMigration, true)
  assert.equal(stored.navigationNotesMigration, true)
  // Later launches leave a list without them alone.
  stored.navigationItems = ['home']
  assert.deepEqual(await migrateNavigation(stored), [])

  // Lists that already gained the Twitch page gain only the Notes page.
  const twitchMigrated = { navigationItems: ['home'], navigationTwitchMigration: true }
  assert.deepEqual(await migrateNavigation(twitchMigrated), [['updateNavigationItems', ['home', 'notes']]])

  // Without a saved list, the defaults already have them.
  const fresh = {}
  assert.deepEqual(await migrateNavigation(fresh), [])
  assert.equal(fresh.navigationTwitchMigration, true)
  assert.equal(fresh.navigationNotesMigration, true)

  // A failed save leaves the marker unset, so the next launch retries.
  const failing = { navigationItems: ['home'] }
  await migrateNavigation(failing, false)
  assert.equal(failing.navigationTwitchMigration, undefined)
  assert.equal(failing.navigationNotesMigration, undefined)
  await migrateNavigation(failing)
  assert.deepEqual([...failing.navigationItems], ['home', 'twitch', 'notes'])
})

const autoLoadCommentsMigrationStart = settingsSource.indexOf('      // Auto Load Next Page used to control comments too')
const autoLoadCommentsMigrationEnd = settingsSource.indexOf('      if (legacyHideAiVideoSummariesEntry)', autoLoadCommentsMigrationStart)

const syncTimestampWriterStart = settingsSource.indexOf('function updateSettingSyncTimestamp(')
const syncTimestampWriterEnd = settingsSource.indexOf('const settingWrites =', syncTimestampWriterStart)
const lockedSettingUpdateStart = settingsSource.indexOf('/** @type {Map<string, Promise<unknown>>} */')
const lockedSettingUpdateEnd = settingsSource.indexOf('/**\n * Applies `update` to the saved bookmarks', lockedSettingUpdateStart)

/**
 * @param {Record<string, unknown>} stored
 * @param {Record<string, number>} [startupEditTimes] edit times saved earlier in startup
 */
async function migrateAutoLoadComments(stored, startupEditTimes) {
  const userSettings = Object.entries(stored).map(([_id, value]) => ({ _id, value }))
  // Earlier startup steps save edit times after reading the settings.
  if (startupEditTimes) stored.syncServerSettingUpdatedAt = startupEditTimes
  const commits = {}
  await vm.runInNewContext(`(async () => {
    ${settingsSource.slice(syncTimestampWriterStart, syncTimestampWriterEnd)}
    ${settingsSource.slice(lockedSettingUpdateStart, lockedSettingUpdateEnd)}
    ${settingsSource.slice(autoLoadCommentsMigrationStart, autoLoadCommentsMigrationEnd)}
  })()`, {
    userSettings,
    commit: (mutation, value) => { commits[mutation] = value },
    DBSettingHandlers: {
      findValue: async key => stored[key],
      upsert: async (key, value) => { stored[key] = value },
    },
    isSettingSyncable: () => true,
    CUSTOM_THEMES_SYNC_KEY: 'customThemes',
    console,
  })
  // Objects from the script's context have another realm's prototype.
  return JSON.parse(JSON.stringify({ stored, commits }))
}

test('startup copies Auto Load Next Page to comments with its sync edit time', async () => {
  const editTimes = { generalAutoLoadMorePaginatedItemsEnabled: 20, keyboardShortcuts: 30 }
  assert.deepEqual(await migrateAutoLoadComments({
    generalAutoLoadMorePaginatedItemsEnabled: false,
    syncServerSettingUpdatedAt: { generalAutoLoadMorePaginatedItemsEnabled: 20 },
  }, { generalAutoLoadMorePaginatedItemsEnabled: 20, keyboardShortcuts: 30 }), {
    stored: {
      generalAutoLoadMorePaginatedItemsEnabled: false,
      autoLoadComments: false,
      // Keeps the edit time an earlier startup migration saved.
      syncServerSettingUpdatedAt: { ...editTimes, autoLoadComments: 20 },
    },
    commits: { setAutoLoadComments: false, setSyncServerSettingUpdatedAt: { ...editTimes, autoLoadComments: 20 } },
  })

  // Without a recorded edit, the copy is not an edit either.
  assert.deepEqual(await migrateAutoLoadComments({}), {
    stored: { autoLoadComments: true },
    commits: { setAutoLoadComments: true },
  })

  // A saved choice is never replaced.
  assert.deepEqual(await migrateAutoLoadComments({
    generalAutoLoadMorePaginatedItemsEnabled: false,
    autoLoadComments: true,
  }), {
    stored: { generalAutoLoadMorePaginatedItemsEnabled: false, autoLoadComments: true },
    commits: {},
  })
})

test('replaces the switches that turned settings on and off in stored settings', async () => {
  const settings = memoryDatastore('settings')
  await settings.insertAsync([
    { _id: 'hideHome', value: true },
    { _id: 'hidePopularVideos', value: false },
    { _id: 'hideTrendingVideos', value: true },
    { _id: 'enableBlockLists', value: true },
    { _id: 'blurBlockedItems', value: true },
    { _id: 'useFixedTabWidth', value: false },
    { _id: 'fixedTabWidth', value: 200 },
    { _id: 'ytDlpPreloadEnabled', value: true },
    { _id: 'ytDlpPreloadConcurrency', value: 8 },
    { _id: 'updateRelativeTimestamps', value: false },
    { _id: 'ytDlpDownloadUseCookies', value: false },
    { _id: 'ytDlpSubtitleUseCookies', value: true },
    { _id: 'syncServerSettingUpdatedAt', value: { enableBlockLists: 10, blurBlockedItems: 20, useFixedTabWidth: 30, fixedTabWidth: 15 } },
  ])

  await migrateStoredSettings(settings)
  // A second run must not change choices made after the upgrade.
  await settings.updateAsync({ _id: 'fixedTabWidth' }, { _id: 'fixedTabWidth', value: 120 })
  await migrateStoredSettings(settings)

  const stored = Object.fromEntries((await settings.findAsync({})).map(({ _id, value }) => [_id, value]))
  assert.deepEqual(stored, {
    navigationItems: DEFAULT_NAVIGATION_ITEMS.filter(id => id !== 'home' && id !== 'trending'),
    blockedItemsMode: 'blur',
    fixedTabWidth: 120,
    // Enabled preloading kept the former default count.
    ytDlpPreloadCount: 2,
    ytDlpPreloadConcurrency: 8,
    ytDlpCookieUses: ['subtitles'],
    // The width keeps the newer edit time of the switch that turned it off.
    syncServerSettingUpdatedAt: { enableBlockLists: 10, blurBlockedItems: 20, blockedItemsMode: 20, useFixedTabWidth: 30, fixedTabWidth: 30 },
  })
})

test('turns off preloading and fixed tab widths whose switch was off, and Always Use Cookies covers every use', async () => {
  const settings = memoryDatastore('settings')
  await settings.insertAsync([
    { _id: 'enableBlockLists', value: false },
    { _id: 'blurBlockedItems', value: true },
    { _id: 'useFixedTabWidth', value: true },
    { _id: 'ytDlpPreloadEnabled', value: false },
    { _id: 'ytDlpPreloadCount', value: 5 },
    { _id: 'ytDlpPlaybackAlwaysUseCookies', value: true },
    { _id: 'ytDlpDownloadUseCookies', value: false },
  ])

  await migrateStoredSettings(settings)

  const stored = Object.fromEntries((await settings.findAsync({})).map(({ _id, value }) => [_id, value]))
  assert.deepEqual(stored, {
    blockedItemsMode: 'show',
    // Fixed widths kept the former default width.
    fixedTabWidth: 180,
    ytDlpPreloadCount: 0,
    ytDlpCookieUses: ['playback', 'downloads', 'subtitles'],
  })
})

test('imports the switches that turned settings on and off', () => {
  assert.deepEqual(migrateLegacySettings({
    enableBlockLists: true,
    blurBlockedItems: false,
    useFixedTabWidth: false,
    fixedTabWidth: 200,
    ytDlpPreloadEnabled: true,
    ytDlpPreloadCount: 4,
    ytDlpPreloadConcurrency: 8,
    updateRelativeTimestamps: false,
    quickSettings: ['enableBlockLists'],
  }), {
    blockedItemsMode: 'hide',
    fixedTabWidth: 0,
    ytDlpPreloadCount: 4,
    ytDlpPreloadConcurrency: 8,
    quickSettings: ['blockedItemsMode'],
  })
  // A count of 0 kept preloading off even with the switch on.
  assert.deepEqual(migrateLegacySettings({ ytDlpPreloadEnabled: true, ytDlpPreloadCount: 0 }), { ytDlpPreloadCount: 0 })
  // Current exports hold only the values.
  assert.deepEqual(migrateLegacySettings({ fixedTabWidth: 0, ytDlpPreloadCount: 3 }), { fixedTabWidth: 0, ytDlpPreloadCount: 3 })
})

test('migrates the Compact Mobile Mini Player switch to the mobile mini player controls', async () => {
  const compact = ['title', 'playPause']
  const custom = ['next', 'playPause']
  for (const [initial, expected] of [
    [
      [
        { _id: 'compactMobileMiniPlayer', value: true },
        { _id: 'syncServerSettingsExcluded', value: ['compactMobileMiniPlayer'] },
        { _id: 'syncServerSettingUpdatedAt', value: { compactMobileMiniPlayer: 20 } },
      ],
      {
        phoneMiniPlayerControls: compact,
        syncServerSettingsExcluded: ['phoneMiniPlayerControls'],
        syncServerSettingUpdatedAt: { compactMobileMiniPlayer: 20, phoneMiniPlayerControls: 20 },
      },
    ],
    [[{ _id: 'compactMobileMiniPlayer', value: false }], {}],
    // Profiles' own lists converted from the switch keep its edit time too.
    [
      [{
        _id: 'syncServerSettingUpdatedAt',
        value: {
          'profileSettings-636172/compactMobileMiniPlayer': 20,
          'profileSettings-62696b65/compactMobileMiniPlayer': 20,
          'profileSettings-62696b65/phoneMiniPlayerControls': 30,
        },
      }],
      {
        syncServerSettingUpdatedAt: {
          'profileSettings-636172/compactMobileMiniPlayer': 20,
          'profileSettings-636172/phoneMiniPlayerControls': 20,
          'profileSettings-62696b65/compactMobileMiniPlayer': 20,
          'profileSettings-62696b65/phoneMiniPlayerControls': 30,
        },
      },
    ],
    [
      [{ _id: 'compactMobileMiniPlayer', value: true }, { _id: 'phoneMiniPlayerControls', value: custom }],
      { phoneMiniPlayerControls: custom },
    ],
    // A list the migration keeps also keeps its own edit time.
    [
      [
        { _id: 'compactMobileMiniPlayer', value: true },
        { _id: 'phoneMiniPlayerControls', value: custom },
        { _id: 'syncServerSettingUpdatedAt', value: { compactMobileMiniPlayer: 30, phoneMiniPlayerControls: 20 } },
      ],
      {
        phoneMiniPlayerControls: custom,
        syncServerSettingUpdatedAt: { compactMobileMiniPlayer: 30, phoneMiniPlayerControls: 20 },
      },
    ],
  ]) {
    const settings = memoryDatastore('settings')
    await settings.insertAsync(initial)

    await migrateStoredSettings(settings)
    await migrateStoredSettings(settings)

    const stored = Object.fromEntries((await settings.findAsync({})).map(({ _id, value }) => [_id, value]))
    assert.deepEqual(stored, expected)
  }

  assert.deepEqual(migrateLegacySettings({ compactMobileMiniPlayer: true }), { phoneMiniPlayerControls: compact })
  // An imported switch restores the bar it chose.
  assert.deepEqual(
    migrateLegacySettings({ compactMobileMiniPlayer: false }),
    { phoneMiniPlayerControls: ['title', 'previous', 'rewind', 'playPause', 'forward', 'next'] }
  )
  assert.deepEqual(
    migrateLegacySettings({ compactMobileMiniPlayer: true, phoneMiniPlayerControls: custom }),
    { phoneMiniPlayerControls: custom }
  )

  // Older versions keep syncing the switch, which decides until the list is edited after it.
  const switchedOn = { key: 'compactMobileMiniPlayer', value: true, updatedAt: 20 }
  assert.deepEqual(
    migrateLegacySyncedSettings({ compactMobileMiniPlayer: switchedOn }).phoneMiniPlayerControls,
    { key: 'phoneMiniPlayerControls', value: compact, updatedAt: 20 }
  )
  assert.deepEqual(migrateLegacySyncedSettings({
    compactMobileMiniPlayer: { ...switchedOn, value: false, updatedAt: 30 },
    phoneMiniPlayerControls: { key: 'phoneMiniPlayerControls', value: compact, updatedAt: 20 },
  }).phoneMiniPlayerControls.value, ['title', 'previous', 'rewind', 'playPause', 'forward', 'next'])
  const edited = { key: 'phoneMiniPlayerControls', value: custom, updatedAt: 30 }
  assert.equal(migrateLegacySyncedSettings({ compactMobileMiniPlayer: switchedOn, phoneMiniPlayerControls: edited }).phoneMiniPlayerControls, edited)
})

test('reads synced switches from older versions until a newer value is synced', () => {
  const migrated = migrateLegacySyncedSettings({
    enableBlockLists: { key: 'enableBlockLists', value: true, updatedAt: 10 },
    blurBlockedItems: { key: 'blurBlockedItems', value: true, updatedAt: 30 },
    useFixedTabWidth: { key: 'useFixedTabWidth', value: false, updatedAt: 20 },
    fixedTabWidth: { key: 'fixedTabWidth', value: 200, updatedAt: 10 },
    ytDlpPreloadEnabled: { key: 'ytDlpPreloadEnabled', value: false, updatedAt: 10 },
    ytDlpPreloadCount: { key: 'ytDlpPreloadCount', value: 4, updatedAt: 20 },
  })
  assert.deepEqual(migrated.blockedItemsMode, { key: 'blockedItemsMode', value: 'blur', updatedAt: 30 })
  assert.deepEqual(migrated.fixedTabWidth, { key: 'fixedTabWidth', value: 0, updatedAt: 20 })
  // The count was synced after the switch, so it is the newer choice.
  assert.deepEqual(migrated.ytDlpPreloadCount, { key: 'ytDlpPreloadCount', value: 4, updatedAt: 20 })

  const current = { key: 'blockedItemsMode', value: 'show', updatedAt: 5 }
  assert.equal(migrateLegacySyncedSettings({
    enableBlockLists: { key: 'enableBlockLists', value: true, updatedAt: 10 },
    blockedItemsMode: current,
  }).blockedItemsMode, current)
})

test('replaces the switch for each choice with a list of the choices that were on', async () => {
  const settings = memoryDatastore('settings')
  await settings.insertAsync([
    { _id: 'showChromecastButton', value: true },
    { _id: 'showFcastButton', value: false },
    { _id: 'showDlnaCastButton', value: true },
    { _id: 'ytDlpAutomaticDownloadsRequireCharging', value: false },
    { _id: 'syncServerSettingUpdatedAt', value: { showChromecastButton: 10, showDlnaCastButton: 30 } },
  ])

  await migrateStoredSettings(settings)
  // A second run must not change choices made after the upgrade.
  await settings.updateAsync({ _id: 'castProtocols' }, { _id: 'castProtocols', value: ['fcast'] })
  await migrateStoredSettings(settings)

  const stored = Object.fromEntries((await settings.findAsync({})).map(({ _id, value }) => [_id, value]))
  assert.deepEqual(stored, {
    castProtocols: ['fcast'],
    ytDlpAutomaticDownloadConditions: [],
    syncServerSettingUpdatedAt: { showChromecastButton: 10, showDlnaCastButton: 30, castProtocols: 30 },
  })

  assert.deepEqual(migrateLegacySettings({
    ytDlpAutomaticDownloadsRequireUnmetered: true,
    ytDlpAutomaticDownloadsRequireCharging: true,
  }), {
    ytDlpAutomaticDownloadConditions: ['unmetered', 'charging'],
  })

  const migrated = migrateLegacySyncedSettings({
    showFcastButton: { key: 'showFcastButton', value: true, updatedAt: 10 },
    showDlnaCastButton: { key: 'showDlnaCastButton', value: false, updatedAt: 20 },
  })
  assert.deepEqual(migrated.castProtocols, { key: 'castProtocols', value: ['fcast'], updatedAt: 20 })
  const current = { key: 'castProtocols', value: ['dlna'], updatedAt: 5 }
  assert.equal(migrateLegacySyncedSettings({ ...migrated, castProtocols: current }).castProtocols, current)
})
