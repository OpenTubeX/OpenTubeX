import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

import { migrateLegacySettings, migrateStoredSettings, splitOutSettingValues } from '../../src/datastores/settingsMigrations.js'
import { DEFAULT_NAVIGATION_ITEMS } from '../../src/navigationItems.js'
import { DEFAULT_QUICK_SETTINGS } from '../../src/renderer/helpers/quickSettings.js'
import { migrateSyncServerUrl, migrateYouTubeAccount } from '../../src/renderer/helpers/settings-migrations.js'
import { migrateLegacySyncedSettings } from '../../src/renderer/helpers/sync-settings-conflict.js'
import * as seenMarkSettings from '../../src/subscriptionSeenMarkSettings.js'
import { withLock } from '../../src/renderer/helpers/locks.js'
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

test('keeps asking before language model downloads when the former switch was off', () => {
  assert.deepEqual(migrateLegacySettings({ autoDownloadTranslationModels: false }), {
    translationModelDownloads: 'ask',
  })
  assert.deepEqual(migrateLegacySettings({ autoDownloadTranslationModels: true }), {
    translationModelDownloads: 'always',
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

/**
 * The settings datastore with writes that touch `failingIds` failing, until `failing.ids` is emptied.
 * @param {Record<string, unknown>} initial
 * @param {string[]} failingIds
 */
async function settingsWithFailingWrites(initial, failingIds) {
  const settings = memoryDatastore('settings')
  await settings.insertAsync(Object.entries(initial).map(([_id, value]) => ({ _id, value })))
  const failing = { ids: failingIds }
  const idsOf = query => [query?._id?.$in ?? query?._id].flat()
  const check = ids => {
    const id = ids.find(id => failing.ids.includes(id))
    if (id !== undefined) throw new Error(`Failed to write ${id}`)
  }
  for (const [method, ids] of [
    ['updateAsync', query => idsOf(query)],
    ['removeAsync', query => idsOf(query)],
    ['replaceManyAsync', (docs, removedIds = []) => [...docs.map(doc => doc._id), ...removedIds]],
  ]) {
    const original = settings[method].bind(settings)
    settings[method] = async (...args) => {
      check(ids(...args))
      return original(...args)
    }
  }
  const read = async () => Object.fromEntries((await settings.findAsync({})).map(({ _id, value }) => [_id, value]))
  return { settings, failing, read }
}

test('a failed write keeps the former settings for the next start without failing the others', async () => {
  for (const failingId of ['aiVideoSummaryMode', 'syncServerSettingUpdatedAt', 'hideAiVideoSummaries', 'scrollMiniPlayerEnabled']) {
    const initial = {
      hideAiVideoSummaries: false,
      scrollPlayerMode: 'mini',
      scrollMiniPlayerEnabled: false,
      syncServerSettingUpdatedAt: { hideAiVideoSummaries: 20 },
    }
    const { settings, failing, read } = await settingsWithFailingWrites(initial, [failingId])

    // The settings still load.
    await migrateStoredSettings(settings)
    assert.deepEqual(await read(), initial, `failed ${failingId}`)

    // The next start migrates them, with the edit time of the former setting.
    failing.ids = []
    await migrateStoredSettings(settings)
    const migrated = await read()
    assert.equal(migrated.aiVideoSummaryMode, 'collapsed', `retried after ${failingId}`)
    assert.equal(migrated.syncServerSettingUpdatedAt.aiVideoSummaryMode, 20, `retried after ${failingId}`)
    // Keeping the player visible came from the newer When Scrolling Down select.
    assert.notEqual(migrated.keepPlayerVisibleOnScroll, false, `retried after ${failingId}`)
    for (const key of ['hideAiVideoSummaries', 'scrollPlayerMode', 'scrollMiniPlayerEnabled']) {
      assert.equal(Object.hasOwn(migrated, key), false, `retried after ${failingId}: ${key}`)
    }
  }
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

test('startup persists the new sync URL and sign-in ID, and retries after a failed write without clearing the session', async () => {
  const source = await readFile(new URL('../../src/renderer/store/modules/settings.js', import.meta.url), 'utf8')
  const start = source.indexOf('      for (const { _id, value } of userSettings)')
  const end = source.indexOf('      // Settings split out of one that is still a setting', start)
  assert.ok(start >= 0 && end > start)
  const stored = {
    syncServerUrl: 'https://sync.d3sox.me',
    syncServerToken: 'existing-token',
    syncServerPrivacyKey: 'existing-key',
    syncServerDeviceId: 'existing-device',
    // Signed in before the sign-in ID existed
    youTubeAccount: { credentials: { refresh_token: 'refresh' }, pageId: null },
  }
  let failWrite = true
  let writes = 0
  let otherWindowAccount = null
  const run = async () => {
    const loaded = {}
    await vm.runInNewContext(`(async () => { ${source.slice(start, end)} })()`, {
      userSettings: Object.entries(stored).map(([_id, value]) => ({ _id, value })),
      mutationIds: Object.keys(stored),
      defaultMutationId: key => key,
      settingsWithSideEffects: [],
      migrateSyncServerUrl,
      migrateYouTubeAccount,
      shownSeenMarksSetting: seenMarkSettings.shownSeenMarksSetting,
      getDataScope: () => null,
      withLock,
      DBSettingHandlers: {
        findValue: async key => {
          // Another window saved the account since: migrated, or with refreshed credentials.
          if (key === 'youTubeAccount' && otherWindowAccount) stored[key] = otherWindowAccount(stored[key])
          return stored[key]
        },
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
  const first = await run()
  assert.equal(first.syncServerUrl, 'https://sync.d3sox.me')
  assert.equal(first.youTubeAccount.signInId, undefined)
  failWrite = false
  const migrated = await run()
  assert.equal(migrated.syncServerUrl, 'https://sync.opentubex.org')
  assert.equal(typeof migrated.youTubeAccount.signInId, 'string')
  assert.equal(migrated.youTubeAccount.credentials.refresh_token, 'refresh')
  // Later starts keep it, so the ratings saved with it stay.
  const signInId = migrated.youTubeAccount.signInId
  assert.equal((await run()).syncServerUrl, 'https://sync.opentubex.org')
  assert.equal(stored.youTubeAccount.signInId, signInId)
  assert.equal(writes, 4)

  // A window that loaded the account before another one migrated it keeps that one's ID.
  delete stored.youTubeAccount.signInId
  otherWindowAccount = account => ({ ...account, signInId: 'other-window' })
  assert.equal((await run()).youTubeAccount.signInId, 'other-window')
  assert.equal(writes, 4)

  // Or migrates the credentials another window refreshed meanwhile.
  delete stored.youTubeAccount.signInId
  otherWindowAccount = ({ signInId: _signInId, ...account }) => ({ ...account, credentials: { refresh_token: 'refreshed' } })
  const refreshed = (await run()).youTubeAccount
  assert.equal(refreshed.credentials.refresh_token, 'refreshed')
  assert.equal(typeof refreshed.signInId, 'string')
  assert.equal(stored.youTubeAccount.signInId, refreshed.signInId)
  assert.equal(writes, 5)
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
    // The screenshot mode keeps its default, which asks for the folder.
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
    // Keeping the player visible is the default.
    [[{ _id: 'scrollPlayerMode', value: 'mini' }], {}],
    [
      [{ _id: 'scrollMiniPlayerEnabled', value: false }, { _id: 'scrollPlayerMode', value: 'pin' }],
      {},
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
    // Two lines is the default.
    [[{ _id: 'limitTitlesToTwoLines', value: true }], {}],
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
  'const preferredCaptionLocaleEntry = userSettings.find(',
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

const splitOutSettingsStart = settingsSource.indexOf('      // Settings split out of one that is still a setting')
const splitOutSettingsEnd = settingsSource.indexOf('      // Navigation lists saved before a page joined', splitOutSettingsStart)

const syncTimestampWriterStart = settingsSource.indexOf('function updateSettingSyncTimestamp(')
const syncTimestampWriterEnd = settingsSource.indexOf('const settingWrites =', syncTimestampWriterStart)
const lockedSettingUpdateStart = settingsSource.indexOf('/**\n * Runs `persist` inside a lock all windows share')
const lockedSettingUpdateEnd = settingsSource.indexOf('/**\n * Applies `update` to the saved bookmarks', lockedSettingUpdateStart)

/**
 * Runs the startup step that saves settings split out of one that is still a setting.
 * @param {Record<string, unknown>} stored
 * @param {Record<string, number>} [startupEditTimes] edit times saved earlier in startup
 * @param {string[] | ((key: string) => boolean)} [failingWrites] the settings whose saves fail
 */
async function saveSplitOutSettings(stored, startupEditTimes, failingWrites = []) {
  const userSettings = Object.entries(stored).map(([_id, value]) => ({ _id, value }))
  // Earlier startup steps save edit times after reading the settings.
  if (startupEditTimes) stored.syncServerSettingUpdatedAt = startupEditTimes
  const commits = {}
  await vm.runInNewContext(`(async () => {
    ${settingsSource.slice(syncTimestampWriterStart, syncTimestampWriterEnd)}
    ${settingsSource.slice(lockedSettingUpdateStart, lockedSettingUpdateEnd)}
    ${settingsSource.slice(splitOutSettingsStart, splitOutSettingsEnd)}
  })()`, {
    userSettings,
    settingsById: new Map(userSettings.map(entry => [entry._id, entry])),
    splitOutSettingValues,
    defaultMutationId: key => `set${key[0].toUpperCase()}${key.slice(1)}`,
    commit: (mutation, value) => { commits[mutation] = value },
    DBSettingHandlers: {
      findValue: async key => stored[key],
      upsert: async (key, value) => {
        if (typeof failingWrites === 'function' ? failingWrites(key) : failingWrites.includes(key)) {
          throw new Error(`Failed to save ${key}`)
        }
        stored[key] = value
      },
    },
    isSettingSyncable: () => true,
    CUSTOM_THEMES_SYNC_KEY: 'customThemes',
    withLock,
    console: { error() {} },
  })
  // Objects from the script's context have another realm's prototype.
  return JSON.parse(JSON.stringify({ stored, commits }))
}

test('startup saves settings split out of one that is still a setting once, with its sync edit time', async () => {
  const splitOut = {
    navigationItems: DEFAULT_NAVIGATION_ITEMS,
    hideLiveChatReplay: false,
    autoLoadComments: true,
    playlistThumbnailSize: 100,
  }
  const { autoLoadComments: _autoLoadComments, ...withoutComments } = splitOut
  const editTimes = { generalAutoLoadMorePaginatedItemsEnabled: 20, keyboardShortcuts: 30 }
  assert.deepEqual(await saveSplitOutSettings({
    ...withoutComments,
    generalAutoLoadMorePaginatedItemsEnabled: false,
    syncServerSettingUpdatedAt: { generalAutoLoadMorePaginatedItemsEnabled: 20 },
  }, { generalAutoLoadMorePaginatedItemsEnabled: 20, keyboardShortcuts: 30 }), {
    stored: {
      ...splitOut,
      generalAutoLoadMorePaginatedItemsEnabled: false,
      autoLoadComments: false,
      // Keeps the edit time an earlier startup migration saved.
      syncServerSettingUpdatedAt: { ...editTimes, autoLoadComments: 20 },
    },
    commits: { setAutoLoadComments: false, setSyncServerSettingUpdatedAt: { ...editTimes, autoLoadComments: 20 } },
  })

  // Without a recorded edit, the copy is not an edit either. Fresh
  // installations save them too, so a later change of the setting they came
  // from is not copied on the next start.
  assert.deepEqual(await saveSplitOutSettings({}), {
    stored: splitOut,
    commits: {
      setNavigationItems: DEFAULT_NAVIGATION_ITEMS,
      setHideLiveChatReplay: false,
      setAutoLoadComments: true,
      setPlaylistThumbnailSize: 100,
    },
  })
  assert.deepEqual(await saveSplitOutSettings({ hidePlaylists: true, hideLiveChat: true, thumbnailSize: 3 }), {
    stored: {
      hidePlaylists: true,
      hideLiveChat: true,
      thumbnailSize: 3,
      navigationItems: DEFAULT_NAVIGATION_ITEMS.filter(id => id !== 'userplaylists'),
      hideLiveChatReplay: true,
      autoLoadComments: true,
      playlistThumbnailSize: 3,
    },
    commits: {
      setNavigationItems: DEFAULT_NAVIGATION_ITEMS.filter(id => id !== 'userplaylists'),
      setHideLiveChatReplay: true,
      setAutoLoadComments: true,
      setPlaylistThumbnailSize: 3,
    },
  })

  // A failed save of either the value or its edit time leaves both unsaved,
  // so the next start saves them.
  for (const failing of ['syncServerSettingUpdatedAt', 'autoLoadComments']) {
    const stored = {
      ...withoutComments,
      generalAutoLoadMorePaginatedItemsEnabled: false,
      syncServerSettingUpdatedAt: { generalAutoLoadMorePaginatedItemsEnabled: 20 },
    }
    assert.deepEqual((await saveSplitOutSettings(stored, undefined, [failing])).stored, {
      ...withoutComments,
      generalAutoLoadMorePaginatedItemsEnabled: false,
      syncServerSettingUpdatedAt: { generalAutoLoadMorePaginatedItemsEnabled: 20 },
    }, `failed ${failing}`)
    assert.deepEqual((await saveSplitOutSettings(stored)).stored, {
      ...splitOut,
      generalAutoLoadMorePaginatedItemsEnabled: false,
      autoLoadComments: false,
      syncServerSettingUpdatedAt: { generalAutoLoadMorePaginatedItemsEnabled: 20, autoLoadComments: 20 },
    }, `retried after ${failing}`)
  }

  // When restoring the previous edit time fails too, the next start saves the
  // value with the same edit time.
  const stored = {
    ...withoutComments,
    generalAutoLoadMorePaginatedItemsEnabled: false,
    syncServerSettingUpdatedAt: { generalAutoLoadMorePaginatedItemsEnabled: 20 },
  }
  let editTimeWrites = 0
  const failsAfterEditTime = key => key === 'autoLoadComments' || (key === 'syncServerSettingUpdatedAt' && ++editTimeWrites > 1)
  assert.deepEqual((await saveSplitOutSettings(stored, undefined, failsAfterEditTime)).stored, {
    ...withoutComments,
    generalAutoLoadMorePaginatedItemsEnabled: false,
    syncServerSettingUpdatedAt: { generalAutoLoadMorePaginatedItemsEnabled: 20, autoLoadComments: 20 },
  })
  assert.deepEqual((await saveSplitOutSettings(stored)).stored, {
    ...splitOut,
    generalAutoLoadMorePaginatedItemsEnabled: false,
    autoLoadComments: false,
    syncServerSettingUpdatedAt: { generalAutoLoadMorePaginatedItemsEnabled: 20, autoLoadComments: 20 },
  })

  // A saved choice is never replaced.
  assert.deepEqual(await saveSplitOutSettings({
    ...splitOut,
    generalAutoLoadMorePaginatedItemsEnabled: false,
    hideLiveChat: true,
  }), {
    stored: { ...splitOut, generalAutoLoadMorePaginatedItemsEnabled: false, hideLiveChat: true },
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

test('a synced setting read from the first of several former settings keeps that one\'s edit time', () => {
  const migrated = migrateLegacySyncedSettings({
    scrollPlayerMode: { key: 'scrollPlayerMode', value: 'off', updatedAt: 10 },
    scrollMiniPlayerEnabled: { key: 'scrollMiniPlayerEnabled', value: true, updatedAt: 30 },
  })
  assert.deepEqual(migrated.keepPlayerVisibleOnScroll, { key: 'keepPlayerVisibleOnScroll', value: false, updatedAt: 10 })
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

const { createDefaultSettings } = await import('../../src/settingsDefaults.js')
const { NON_SYNCABLE_SETTINGS } = await import('../../src/settingTraits.js')
const SETTING_DEFAULTS = createDefaultSettings({ supportsLocalApi: true, isElectron: true })
const FORMER_DEFAULT_QUICK_SETTINGS = ['baseTheme', 'mainColor', 'uiScale', 'thumbnailSize', 'defaultQuality', 'playNextVideo',
  'enableSubtitlesByDefault', 'listType', 'playlistViewType', 'hideRecommendedVideos', 'hideComments', 'currentLocale', 'region']

/**
 * Saved, imported or synced settings from older versions, and the settings the
 * app shows for them afterwards. Synced entries get edit time 10, except the
 * current settings that they also hold, which get 20 unless `times` says
 * otherwise. Settings that stay on each device don't sync. Saved former
 * settings have sync edit time 10, which the settings derived from them keep.
 * @type {Array<[Record<string, unknown>, Record<string, unknown>, { sync?: false, times?: Record<string, number> }?]>}
 */
const LEGACY_SETTING_CASES = [
  [{ currentLocale: 'en_GB' }, { currentLocale: 'en-GB' }],
  [{ externalPlayerCustomArgs: '--a;--b' }, { externalPlayerCustomArgs: '["--a","--b"]' }],
  [{ externalPlayerCustomArgs: '' }, { externalPlayerCustomArgs: '[]' }],
  [{ defaultTheatreMode: true }, { defaultViewingMode: 'theatre' }],
  [{ saveWatchedProgress: false }, { watchedProgressSavingMode: 'never' }],
  [{ screenshotAskPath: false }, { screenshotMode: 'default_folder' }],
  [{ landingPage: 'settings' }, { landingPage: 'subscriptions' }],
  [
    { rememberPlaybackSpeedPerChannel: false, autoUpdateChannelPlaybackSpeeds: true },
    { autoUpdateChannelPlaybackSpeeds: false },
    { times: { autoUpdateChannelPlaybackSpeeds: 5 } },
  ],
  [{ rememberVolumePerChannel: true, autoUpdateChannelVolumes: true }, { autoUpdateChannelVolumes: true }],
  [{ hideVideoDescription: true }, { videoDescriptionMode: 'hide' }],
  [{ limitTitlesToTwoLines: false }, { titleLineLimit: 0 }],
  [{ holdToDoublePlaybackSpeed: false }, { holdPlaybackRateMultiplier: 0 }],
  [{ showThumbnailPreviews: false }, { thumbnailPreviewMode: 'off' }],
  [{ thumbnailDataSaver: true }, { thumbnailDataSaverMode: 'always' }],
  [{ rotateFullscreenToLandscape: false }, { fullscreenLandscapeRotation: 'never' }],
  [{ rotateFullscreenToLandscape: false, fullscreenLandscapeRotation: 'button' }, { fullscreenLandscapeRotation: 'button' }],
  [{ scrollPlayerMode: 'off', scrollMiniPlayerEnabled: true }, { keepPlayerVisibleOnScroll: false }],
  [{ autoPictureInPictureMode: 'never' }, { keepPlayerVisibleOnScroll: false, autoPictureInPictureTriggers: [] }],
  [{ autoPictureInPictureMode: 'both' }, { keepPlayerVisibleOnScroll: true, autoPictureInPictureTriggers: ['tab', 'minimize'] }],
  [
    { autoPictureInPictureOnTabChange: true, autoPictureInPictureMode: 'never', scrollMiniPlayerEnabled: true },
    { autoPictureInPictureTriggers: ['tab', 'minimize'], keepPlayerVisibleOnScroll: true },
  ],
  [
    { hideHome: true, hidePlaylists: true },
    { navigationItems: DEFAULT_NAVIGATION_ITEMS.filter(id => id !== 'home' && id !== 'userplaylists'), hidePlaylists: true },
    { sync: false },
  ],
  [{ enableBlockLists: true, blurBlockedItems: true }, { blockedItemsMode: 'blur' }],
  [{ compactMobileMiniPlayer: true }, { phoneMiniPlayerControls: ['title', 'playPause'] }],
  [{ useFixedTabWidth: true }, { fixedTabWidth: 180 }],
  [{ ytDlpPreloadEnabled: true, ytDlpPreloadCount: 4 }, { ytDlpPreloadCount: 4 }],
  [{ ytDlpSubtitleUseCookies: true }, { ytDlpCookieUses: ['downloads', 'subtitles'] }],
  [{ showFcastButton: true, showDlnaCastButton: false }, { castProtocols: ['fcast'] }],
  [{ ytDlpAutomaticDownloadsRequireCharging: true }, { ytDlpAutomaticDownloadConditions: ['charging'] }],
  [{ updateRelativeTimestamps: false, monoAudio: true, scrollMiniPlayerOnAllTabs: true, confirmRefreshAllFeeds: false }, {}],
  [{ showSubscriptionRefreshToast: false }, { showProgressBarToast: false }],
  [{ hideLiveChat: true }, { hideLiveChat: true, hideLiveChatReplay: true }, { sync: false }],
  [{ generalAutoLoadMorePaginatedItemsEnabled: false }, { generalAutoLoadMorePaginatedItemsEnabled: false, autoLoadComments: false }],
  [{ useVerticalTabBar: true }, { tabBarPosition: 'left' }],
  [{ thumbnailSize: 150 }, { thumbnailSize: 150, playlistThumbnailSize: 150 }, { sync: false }],
  [{ moveDownloadsToQuickSettings: false }, { moveDownloadsToAppHeader: true }],
  [{ hideAiVideoSummaries: false }, { aiVideoSummaryMode: 'collapsed' }],
  [{ quickSettings: ['hideComments', 'compactMobileMiniPlayer'] }, { quickSettings: ['hideComments', 'phoneMiniPlayerControls'] }],
  [{ quickSettings: FORMER_DEFAULT_QUICK_SETTINGS }, { quickSettings: DEFAULT_QUICK_SETTINGS }],
  [{ syncServerSettingsExcluded: ['limitTitlesToTwoLines'] }, { syncServerSettingsExcluded: ['titleLineLimit'] }],

  // A saved replacement wins over the former setting.
  [{ saveWatchedProgress: false, watchedProgressSavingMode: 'always' }, { watchedProgressSavingMode: 'always' }],
  [{ hideVideoDescription: true, videoDescriptionMode: 'expanded' }, { videoDescriptionMode: 'expanded' }],
  [{ limitTitlesToTwoLines: false, titleLineLimit: 3 }, { titleLineLimit: 3 }],
  [{ holdToDoublePlaybackSpeed: false, holdPlaybackRateMultiplier: 3 }, { holdPlaybackRateMultiplier: 3 }],
  [{ showThumbnailPreviews: false, thumbnailPreviewMode: 'video' }, { thumbnailPreviewMode: 'video' }],
  [{ thumbnailDataSaver: true, thumbnailDataSaverMode: 'metered' }, { thumbnailDataSaverMode: 'metered' }],
  [{ compactNavigationLabels: true, navigationBarLabels: 'active' }, { navigationBarLabels: 'active' }],
  [{ scrollPlayerMode: 'off', keepPlayerVisibleOnScroll: true }, { keepPlayerVisibleOnScroll: true }],
  [
    { autoPictureInPictureMode: 'both', autoPictureInPictureTriggers: ['blur'], keepPlayerVisibleOnScroll: false },
    { autoPictureInPictureTriggers: ['blur'], keepPlayerVisibleOnScroll: false },
  ],
  [{ hideHome: true, navigationItems: ['history'] }, { navigationItems: ['history'] }, { sync: false }],
  [{ enableBlockLists: false, blockedItemsMode: 'blur' }, { blockedItemsMode: 'blur' }],
  [{ compactMobileMiniPlayer: true, phoneMiniPlayerControls: ['next', 'playPause'] }, { phoneMiniPlayerControls: ['next', 'playPause'] }],
  [{ ytDlpPlaybackAlwaysUseCookies: true, ytDlpCookieUses: ['subtitles'] }, { ytDlpCookieUses: ['subtitles'] }],
  [{ showFcastButton: true, castProtocols: ['dlna'] }, { castProtocols: ['dlna'] }],
  [{ showSubscriptionRefreshToast: false, showProgressBarToast: true }, { showProgressBarToast: true }],
  [{ hideLiveChat: true, hideLiveChatReplay: false }, { hideLiveChat: true, hideLiveChatReplay: false }, { sync: false }],
  [
    { generalAutoLoadMorePaginatedItemsEnabled: false, autoLoadComments: true },
    { generalAutoLoadMorePaginatedItemsEnabled: false, autoLoadComments: true },
  ],
  [{ useVerticalTabBar: true, tabBarPosition: 'right' }, { tabBarPosition: 'right' }],
  [{ thumbnailSize: 150, playlistThumbnailSize: 120 }, { thumbnailSize: 150, playlistThumbnailSize: 120 }, { sync: false }],
  [{ moveDownloadsToQuickSettings: false, moveDownloadsToAppHeader: false }, { moveDownloadsToAppHeader: false }],
  [{ hideAiVideoSummaries: false, aiVideoSummaryMode: 'expanded' }, { aiVideoSummaryMode: 'expanded' }],
  // These former settings decide even over a saved replacement.
  [{ defaultTheatreMode: true, defaultViewingMode: 'fullscreen' }, { defaultViewingMode: 'theatre' }, { times: { defaultViewingMode: 5 } }],
  [{ screenshotAskPath: false, screenshotMode: 'prompt_folder' }, { screenshotMode: 'default_folder' }, { times: { screenshotMode: 5 } }],
  [{ useFixedTabWidth: false, fixedTabWidth: 200 }, { fixedTabWidth: 0 }, { times: { fixedTabWidth: 5 } }],
  [{ ytDlpPreloadEnabled: false, ytDlpPreloadCount: 4 }, { ytDlpPreloadCount: 0 }, { times: { ytDlpPreloadCount: 5 } }],
]

/**
 * The given settings as the app shows them: saved values, or their defaults.
 * @param {Record<string, unknown>} values
 * @param {string[]} keys
 */
const shownSettings = (values, keys) => Object.fromEntries(keys.map(key => [key, Object.hasOwn(values, key) ? values[key] : SETTING_DEFAULTS[key]]))

for (const [legacy, expected, { sync = true, times = {} } = {}] of LEGACY_SETTING_CASES) {
  test(`${JSON.stringify(legacy)} migrates the same way when saved, imported and synced`, async () => {
    const keys = Object.keys(expected)
    // Former settings that are no longer settings
    const removed = Object.keys(legacy).filter(key => !Object.hasOwn(expected, key))

    const imported = migrateLegacySettings(legacy)
    assert.deepEqual(shownSettings(imported, keys), expected, 'imported')
    for (const key of removed) assert.equal(Object.hasOwn(imported, key), false, `imported ${key}`)

    // Saved settings migrate before the settings load, and startup saves the
    // settings split out of others once they loaded.
    const settings = memoryDatastore('settings')
    await settings.insertAsync([
      ...Object.entries(legacy).map(([_id, value]) => ({ _id, value })),
      ...removed.length > 0 ? [{ _id: 'syncServerSettingUpdatedAt', value: Object.fromEntries(removed.map(key => [key, 10])) }] : [],
    ])
    await migrateStoredSettings(settings)
    const stored = Object.fromEntries((await settings.findAsync({})).map(({ _id, value }) => [_id, value]))
    const splitOut = splitOutSettingValues(new Map(Object.entries(stored)))
    for (const { setting, value } of splitOut) stored[setting] = value
    assert.deepEqual(shownSettings(stored, keys), expected, 'saved')
    for (const key of removed) assert.equal(Object.hasOwn(stored, key), false, `saved ${key}`)
    // Startup saves the edit times of settings split out of others, see its own test.
    for (const key of keys.filter(key => !Object.hasOwn(legacy, key) && !splitOut.some(({ setting }) => setting === key))) {
      assert.equal(stored.syncServerSettingUpdatedAt?.[key], 10, `saved ${key} keeps the edit time of the setting it replaced`)
    }

    const syncedKeys = keys.filter(key => !NON_SYNCABLE_SETTINGS.has(key))
    if (sync) {
      const entries = Object.fromEntries(Object.entries(legacy).map(([key, value]) => [key, {
        key, value, updatedAt: times[key] ?? (Object.hasOwn(expected, key) ? 20 : 10),
      }]))
      const synced = migrateLegacySyncedSettings(entries)
      const syncedValues = Object.fromEntries(Object.entries(synced).map(([key, entry]) => [key, entry.value]))
      assert.deepEqual(shownSettings(syncedValues, syncedKeys), shownSettings(expected, syncedKeys), 'synced')
      for (const key of keys.filter(key => !syncedKeys.includes(key))) {
        assert.equal(synced[key], entries[key], `synced ${key} stays on each device`)
      }
    }
  })
}
