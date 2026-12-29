import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_CUSTOM_THEME, normalizeCustomThemes } from '../../src/customTheme.js'

import { commitCustomThemesEdit } from '../../src/renderer/helpers/customThemeSync.js'
import {
  mergeSettingEntry,
  mergeSettingListEntry,
  mergeProfileSettingsEntry,
  migrateLegacySyncedSettings,
  resolveMergedThemeEntry,
} from '../../src/renderer/helpers/sync-settings-conflict.js'

test('theme sync does not echo colors filled in while loading a received theme', () => {
  const theme = structuredClone({ ...DEFAULT_CUSTOM_THEME, id: 'discussion-1196', name: 'D3SOX' })
  delete theme.colors.watchedThumbnailOverlay
  delete theme.colors.thumbnailBadgeBackground
  delete theme.blurs.thumbnailBadgeBackground
  const received = { key: 'customThemes', value: [theme], updatedAt: 10 }
  const entry = mergeSettingEntry({
    key: 'customThemes',
    value: normalizeCustomThemes(received.value),
    old: received,
    remoteEntry: received,
    now: 100,
  })
  assert.deepEqual(entry, received, 'Loading default colors must not create another sync update')
})

test('theme sync does not echo a desktop theme list sorted by name', () => {
  const themes = normalizeCustomThemes([
    { ...DEFAULT_CUSTOM_THEME, id: 'youtube', name: 'YouTube Web Dark' },
    { ...DEFAULT_CUSTOM_THEME, id: 'd3sox', name: 'D3SOX' },
  ])
  const received = { key: 'customThemes', value: themes, updatedAt: 10 }
  const entry = mergeSettingEntry({
    key: 'customThemes',
    value: [...themes].reverse(),
    old: received,
    remoteEntry: received,
    now: 100,
  })
  assert.deepEqual(entry, received, 'Storage order must not create another sync update')
})

test('equivalent theme snapshots with the same edit time keep the server representation', () => {
  const themes = normalizeCustomThemes([{ ...DEFAULT_CUSTOM_THEME, id: 'theme-1' }])
  const withoutDefaults = structuredClone(themes)
  delete withoutDefaults[0].colors.watchedThumbnailOverlay
  delete withoutDefaults[0].colors.thumbnailBadgeBackground
  delete withoutDefaults[0].blurs.thumbnailBadgeBackground
  for (const [saved, remote] of [[withoutDefaults, themes], [themes, withoutDefaults]]) {
    const remoteEntry = { key: 'customThemes', value: remote, updatedAt: 10 }
    const entry = mergeSettingEntry({
      key: 'customThemes',
      value: themes,
      old: { key: 'customThemes', value: saved, updatedAt: 10 },
      remoteEntry,
      localUpdatedAt: 5,
      now: 100,
    })
    assert.deepEqual(entry, remoteEntry, 'An unchanged snapshot must not overwrite the server on a timestamp tie')
  }
})

test('unchanged settings accept the server on an edit-time tie and retain a newer snapshot', () => {
  const old = { key: 'baseTheme', value: 'dark', updatedAt: 10 }
  const remoteEntry = { key: 'baseTheme', value: 'light', updatedAt: 10 }
  assert.deepEqual(mergeSettingEntry({ key: 'baseTheme', value: 'dark', old, remoteEntry, now: 100 }), remoteEntry)
  assert.deepEqual(mergeSettingEntry({
    key: 'baseTheme', value: 'dark', old: { ...old, updatedAt: 20 }, remoteEntry, now: 100,
  }), { ...old, updatedAt: 20 })
})

for (const [change, edit] of [
  ['rename', themes => { themes[0].name = 'Renamed' }],
  ['color', themes => { themes[0].colors.primaryText = '#123456' }],
  ['custom overlay', themes => { themes[0].colors.watchedThumbnailOverlay = '#abcdef80' }],
  ['custom badge background', themes => { themes[0].colors.thumbnailBadgeBackground = '#abcdef80' }],
  ['blur', themes => { themes[0].blurs.cardBackground = 20 }],
  ['addition', themes => { themes.push({ ...structuredClone(themes[0]), id: 'added' }) }],
  ['deletion', themes => { themes.pop() }],
]) {
  test(`theme sync still uploads a real ${change}`, () => {
    const original = normalizeCustomThemes([{ ...DEFAULT_CUSTOM_THEME, id: 'theme-1' }])
    const value = structuredClone(original)
    edit(value)
    const received = { key: 'customThemes', value: original, updatedAt: 10 }
    const entry = mergeSettingEntry({
      key: 'customThemes', value, old: received, remoteEntry: received, localUpdatedAt: 20, now: 100,
    })
    assert.deepEqual(entry, { key: 'customThemes', value, updatedAt: 20 })
    assert.deepEqual(received.value, original)
  })
}

test('normalizes newer theme selections against a winning collection deletion', () => {
  const previousThemes = [{ id: 'removed', isDark: true, basedOn: 'solarizedDark' }]
  for (const [key, fallback] of Object.entries({
    baseTheme: 'solarizedDark', systemLightTheme: 'openTubeXLight', systemDarkTheme: 'openTubeXDark',
  })) {
    const entry = mergeSettingEntry({
      key,
      value: 'custom:removed',
      old: { key, value: fallback, updatedAt: 10 },
      remoteEntry: { key, value: fallback, updatedAt: 30 },
      localUpdatedAt: 40,
      now: 100,
    })
    assert.equal(entry.value, 'custom:removed')
    assert.deepEqual(resolveMergedThemeEntry(entry, [], previousThemes, 100), {
      key, value: fallback, updatedAt: 100,
    })
  }
})

test('retains valid merged selections and repairs classification changes', () => {
  const themes = [{ id: 'paper', isDark: false }]
  const entry = { key: 'systemLightTheme', value: 'custom:paper', updatedAt: 40 }
  assert.equal(resolveMergedThemeEntry(entry, themes, [], 100), entry)
  assert.deepEqual(resolveMergedThemeEntry({ ...entry, key: 'systemDarkTheme' }, themes, [], 100), {
    key: 'systemDarkTheme', value: 'openTubeXDark', updatedAt: 100,
  })
})

test('uses the actual local edit time instead of the later sync time', () => {
  const entry = mergeSettingEntry({
    key: 'baseTheme',
    value: 'dark',
    old: { key: 'baseTheme', value: 'system', updatedAt: 10 },
    remoteEntry: { key: 'baseTheme', value: 'light', updatedAt: 30 },
    localUpdatedAt: 20,
    now: 100,
  })

  assert.equal(entry.value, 'light')
  assert.equal(entry.updatedAt, 30)
})

test('keeps a genuinely newer local setting edit', () => {
  const entry = mergeSettingEntry({
    key: 'baseTheme',
    value: 'dark',
    old: { key: 'baseTheme', value: 'system', updatedAt: 10 },
    remoteEntry: { key: 'baseTheme', value: 'light', updatedAt: 30 },
    localUpdatedAt: 40,
    now: 100,
  })

  assert.equal(entry.value, 'dark')
  assert.equal(entry.updatedAt, 40)
})

test('does not treat reordered object keys as a local setting edit', () => {
  const remoteEntry = {
    key: 'homeSections',
    value: { subscriptions: true, trending: false },
    updatedAt: 30,
  }
  const entry = mergeSettingEntry({
    key: 'homeSections',
    value: { trending: true, subscriptions: true },
    old: {
      key: 'homeSections',
      value: { subscriptions: true, trending: true },
      updatedAt: 10,
    },
    remoteEntry,
    localUpdatedAt: 40,
    now: 100,
  })

  assert.deepEqual(entry, remoteEntry)
})

test('saves a custom-theme edit with its edit time before publishing the new theme list', async () => {
  const calls = []
  const themes = [{ id: 'theme-1', name: 'Test theme' }]

  await commitCustomThemesEdit({
    dispatch: async (action, payload) => {
      if (action !== 'saveSyncSettingEdit') return calls.push(['dispatch', action, payload])
      calls.push(['dispatch', action, payload.settingId])
      return payload.save()
    },
    commit: (mutation, payload) => calls.push(['commit', mutation, payload]),
    rootGetters: {
      getSystemLightTheme: 'light',
      getSystemDarkTheme: 'dark',
    },
  }, async () => {
    calls.push(['save'])
    return themes
  })

  assert.deepEqual(calls, [
    ['dispatch', 'saveSyncSettingEdit', 'customThemes'],
    ['save'],
    ['commit', 'setCustomThemes', themes],
  ])
})

test('resets a system theme slot when a custom theme changes classification', async () => {
  const calls = []
  const themes = [{ id: 'theme-1', name: 'Test theme', isDark: true }]

  await commitCustomThemesEdit({
    dispatch: async (action, payload) => {
      if (action !== 'saveSyncSettingEdit') return calls.push(['dispatch', action, payload])
      calls.push(['dispatch', action, payload.settingId])
      return payload.save()
    },
    commit: (mutation, payload) => calls.push(['commit', mutation, payload]),
    rootGetters: {
      getSystemLightTheme: 'custom:theme-1',
      getSystemDarkTheme: 'dark',
    },
  }, async () => themes)

  assert.deepEqual(calls, [
    ['dispatch', 'saveSyncSettingEdit', 'customThemes'],
    ['commit', 'setCustomThemes', themes],
    ['dispatch', 'repairShownSetting', { settingId: 'systemLightTheme', value: 'openTubeXLight' }],
  ])
})

test('stops repairing a deleted theme once another profile without it shows', async () => {
  const deleted = { id: 'theme-1', mainColor: 'Green', secondaryColor: 'Pink', basedOn: 'dark' }
  const getters = { getBaseTheme: 'custom:theme-1', getCustomThemes: [deleted], getSystemLightTheme: 'light', getSystemDarkTheme: 'dark' }
  const repairs = []
  await commitCustomThemesEdit({
    dispatch: async (action, payload) => {
      if (action === 'saveSyncSettingEdit') return payload.save()
      repairs.push(payload.settingId)
      // A profile with its own valid theme shows while the first repair saves.
      getters.getBaseTheme = 'dark'
    },
    commit: () => {},
    rootGetters: getters,
  }, async () => [])
  assert.deepEqual(repairs, ['mainColor'])
})

test('uses the custom-theme edit timestamp when resolving a conflict', () => {
  const localThemes = [{ ...DEFAULT_CUSTOM_THEME, id: 'theme-1', name: 'Local' }]
  const remoteThemes = [{ ...DEFAULT_CUSTOM_THEME, id: 'theme-1', name: 'Remote' }]
  const entry = mergeSettingEntry({
    key: 'customThemes',
    value: localThemes,
    old: { key: 'customThemes', value: [], updatedAt: 10 },
    remoteEntry: { key: 'customThemes', value: remoteThemes, updatedAt: 30 },
    localUpdatedAt: 20,
    now: 100,
  })

  assert.deepEqual(entry.value, remoteThemes)
  assert.equal(entry.updatedAt, 30)
})

test('devices read Auto Load Comments from the Auto Load Next Page entry of older versions', () => {
  const key = 'autoLoadComments'
  const legacy = { key: 'generalAutoLoadMorePaginatedItemsEnabled', value: false, updatedAt: 10 }
  const remote = migrateLegacySyncedSettings({ generalAutoLoadMorePaginatedItemsEnabled: legacy })

  // A new device adopts the account's choice instead of uploading its default.
  assert.deepEqual(mergeSettingEntry({ key, value: true, remoteEntry: remote[key], now: 100 }),
    { key, value: false, updatedAt: 10 })
  assert.equal(remote.generalAutoLoadMorePaginatedItemsEnabled, legacy)

  assert.equal(migrateLegacySyncedSettings({
    generalAutoLoadMorePaginatedItemsEnabled: { ...legacy, value: true },
  })[key].value, true)
  const current = { key, value: true, updatedAt: 5 }
  assert.equal(migrateLegacySyncedSettings({ generalAutoLoadMorePaginatedItemsEnabled: legacy, [key]: current })[key], current)
})

test('devices read the Video descriptions select from the Hide Video Description entry of older versions', () => {
  const key = 'videoDescriptionMode'
  const legacy = { key: 'hideVideoDescription', value: true, updatedAt: 10 }
  const remote = migrateLegacySyncedSettings({ hideVideoDescription: legacy })

  // A new device adopts the account's choice instead of uploading its default.
  assert.deepEqual(mergeSettingEntry({ key, value: 'collapsed', remoteEntry: remote[key], now: 100 }),
    { key, value: 'hide', updatedAt: 10 })
  // An upgraded device keeps the choice it migrated locally.
  assert.equal(mergeSettingEntry({ key, value: 'hide', remoteEntry: remote[key], now: 100 }).value, 'hide')
  // A choice changed before the first sync after upgrading wins over the older server entry.
  assert.equal(mergeSettingEntry({
    key, value: 'expanded', old: remote[key], remoteEntry: remote[key], localUpdatedAt: 20, now: 100,
  }).value, 'expanded')

  assert.equal(migrateLegacySyncedSettings({ hideVideoDescription: { ...legacy, value: false } })[key].value, 'collapsed')
  const current = { key, value: 'expanded', updatedAt: 5 }
  assert.equal(migrateLegacySyncedSettings({ hideVideoDescription: legacy, [key]: current })[key], current)

  const pins = { key: 'quickSettings', value: ['hideComments', 'hideVideoDescription'], updatedAt: 10 }
  assert.deepEqual(migrateLegacySyncedSettings({ quickSettings: pins }).quickSettings,
    { ...pins, value: ['hideComments', key] })
})

test('devices read the Hold to Speed Up multiplier from the switch of older versions', () => {
  const legacy = { key: 'holdToDoublePlaybackSpeed', value: false, updatedAt: 10 }
  assert.deepEqual(migrateLegacySyncedSettings({ holdToDoublePlaybackSpeed: legacy }).holdPlaybackRateMultiplier,
    { key: 'holdPlaybackRateMultiplier', value: 0, updatedAt: 10 })
  const current = { key: 'holdPlaybackRateMultiplier', value: 3, updatedAt: 5 }
  assert.equal(migrateLegacySyncedSettings({ holdToDoublePlaybackSpeed: legacy, holdPlaybackRateMultiplier: current }).holdPlaybackRateMultiplier, current)
})

test('sync uses the latest thumbnail preview choice across older and newer devices', () => {
  const legacy = { key: 'showThumbnailPreviews', value: false, updatedAt: 10 }
  assert.deepEqual(migrateLegacySyncedSettings({ showThumbnailPreviews: legacy }).thumbnailPreviewMode,
    { key: 'thumbnailPreviewMode', value: 'off', updatedAt: 10 })
  const current = { key: 'thumbnailPreviewMode', value: 'video', updatedAt: 15 }
  assert.deepEqual(migrateLegacySyncedSettings({ showThumbnailPreviews: { ...legacy, updatedAt: 20 }, thumbnailPreviewMode: current }).thumbnailPreviewMode,
    { key: 'thumbnailPreviewMode', value: 'off', updatedAt: 20 })
  assert.equal(migrateLegacySyncedSettings({ showThumbnailPreviews: legacy, thumbnailPreviewMode: current }).thumbnailPreviewMode, current)
})

test('devices read the Data Saver Thumbnails mode from the switch of older versions', () => {
  const legacy = { key: 'thumbnailDataSaver', value: true, updatedAt: 10 }
  assert.deepEqual(migrateLegacySyncedSettings({ thumbnailDataSaver: legacy }).thumbnailDataSaverMode,
    { key: 'thumbnailDataSaverMode', value: 'always', updatedAt: 10 })
  const current = { key: 'thumbnailDataSaverMode', value: 'metered', updatedAt: 5 }
  assert.equal(migrateLegacySyncedSettings({ thumbnailDataSaver: legacy, thumbnailDataSaverMode: current }).thumbnailDataSaverMode, current)
})

test('devices read the Keep the Player Visible switch from the scroll player settings of older versions', () => {
  const legacy = { key: 'scrollPlayerMode', value: 'off', updatedAt: 10 }
  assert.deepEqual(migrateLegacySyncedSettings({ scrollPlayerMode: legacy }).keepPlayerVisibleOnScroll,
    { key: 'keepPlayerVisibleOnScroll', value: false, updatedAt: 10 })
  const current = { key: 'keepPlayerVisibleOnScroll', value: true, updatedAt: 5 }
  assert.equal(migrateLegacySyncedSettings({ scrollPlayerMode: legacy, keepPlayerVisibleOnScroll: current }).keepPlayerVisibleOnScroll, current)
})

test('devices read the Title Lines select from the Limit Titles to Two Lines switch of older versions', () => {
  const legacy = { key: 'limitTitlesToTwoLines', value: false, updatedAt: 10 }
  assert.deepEqual(migrateLegacySyncedSettings({ limitTitlesToTwoLines: legacy }).titleLineLimit,
    { key: 'titleLineLimit', value: 0, updatedAt: 10 })
  assert.equal(migrateLegacySyncedSettings({ limitTitlesToTwoLines: { ...legacy, value: true } }).titleLineLimit.value, 2)
  const current = { key: 'titleLineLimit', value: 3, updatedAt: 5 }
  assert.equal(migrateLegacySyncedSettings({ limitTitlesToTwoLines: legacy, titleLineLimit: current }).titleLineLimit, current)
})

test('settings of one profile edited on two devices before they sync are all kept', () => {
  const key = 'profileSettings-636172'
  const old = { key, value: { hideComments: false, hideLiveChat: false, iconPack: 'remix' }, updatedAt: 10 }
  // The other device hid live chat and went back to the shared icon pack;
  // this device hid comments and changed live chat later.
  const remoteEntry = { key, value: { hideComments: false, hideLiveChat: true }, updatedAt: 30 }
  const value = { hideComments: true, hideLiveChat: 'later', iconPack: 'remix' }
  const entry = mergeProfileSettingsEntry({ key, value, old, remoteEntry, localUpdatedAt: 40, now: 50 })
  assert.deepEqual(entry.value, { hideComments: true, hideLiveChat: 'later' })
  assert.equal(entry.updatedAt, 40)

  // An earlier edit of a setting the other device changed too loses it.
  const earlier = mergeProfileSettingsEntry({ key, value, old, remoteEntry, localUpdatedAt: 20, now: 50 })
  assert.deepEqual(earlier.value, { hideComments: true, hideLiveChat: true })
  assert.ok(earlier.updatedAt >= remoteEntry.updatedAt, 'The merged settings must replace the server ones on other devices')

  const unchanged = mergeProfileSettingsEntry({ key, value: old.value, old, remoteEntry, now: 50 })
  assert.equal(unchanged, remoteEntry, 'Unedited settings must take the server ones')
})

test('the later edit of a profile setting wins even when one device went back to the synced value', () => {
  const key = 'profileSettings-636172'
  const old = { key, value: { preferredCaptionLocale: 'en' }, updatedAt: 10, settingsUpdatedAt: { preferredCaptionLocale: 10 } }
  const remote = (value, editedAt) => ({
    key, value: { preferredCaptionLocale: value }, updatedAt: editedAt, settingsUpdatedAt: { preferredCaptionLocale: editedAt },
  })
  const local = (value, editedAt) => ({
    key, value: { preferredCaptionLocale: value }, old, localUpdatedAt: editedAt, localSettingUpdatedAt: () => editedAt, now: 50,
  })

  // This device went from en to fr and back to en at 40; the other device chose de at 30.
  const backHere = mergeProfileSettingsEntry({ ...local('en', 40), remoteEntry: remote('de', 30) })
  assert.deepEqual(backHere.value, { preferredCaptionLocale: 'en' })
  assert.deepEqual(backHere.settingsUpdatedAt, { preferredCaptionLocale: 40 })

  // The other device went back to en at 30, after this device chose fr at 20.
  const backThere = remote('en', 30)
  assert.equal(mergeProfileSettingsEntry({ ...local('fr', 20), remoteEntry: backThere }), backThere)

  // Both chose fr; the later edit time is kept so a third device's earlier edit loses.
  const both = mergeProfileSettingsEntry({ ...local('fr', 40), remoteEntry: remote('fr', 20) })
  assert.deepEqual(both.value, { preferredCaptionLocale: 'fr' })
  assert.deepEqual(both.settingsUpdatedAt, { preferredCaptionLocale: 40 })

  // This device set captions at 20 and went back to the shared value at 40,
  // before it synced; the other device's captions from 30 lose.
  const unset = { key, value: {}, updatedAt: 10, settingsUpdatedAt: {} }
  const resetHere = mergeProfileSettingsEntry({
    key, value: {}, old: unset, localUpdatedAt: 40, localSettingUpdatedAt: () => 40, now: 50, remoteEntry: remote('de', 30),
  })
  assert.deepEqual(resetHere.value, {})
  assert.deepEqual(resetHere.settingsUpdatedAt, { preferredCaptionLocale: 40 })

  // Resets that only edit times record reach the server with the later time.
  const resetLater = { key, value: {}, old: unset, localUpdatedAt: 40, localSettingUpdatedAt: () => 40, now: 50 }
  const resetThere = { key, value: {}, updatedAt: 25, settingsUpdatedAt: { preferredCaptionLocale: 25 } }
  assert.deepEqual(mergeProfileSettingsEntry({ ...resetLater, remoteEntry: resetThere }).settingsUpdatedAt, { preferredCaptionLocale: 40 })
  const nothingThere = { key, value: {}, updatedAt: 10, settingsUpdatedAt: {} }
  const onlyHere = mergeProfileSettingsEntry({ ...resetLater, localSettingIds: ['preferredCaptionLocale'], remoteEntry: nothingThere })
  assert.deepEqual(onlyHere.settingsUpdatedAt, { preferredCaptionLocale: 40 })
  // A setting this device doesn't sync keeps the other devices' time.
  const notSynced = mergeProfileSettingsEntry({ ...resetLater, syncsSetting: () => false, remoteEntry: resetThere })
  assert.equal(notSynced, resetThere)
})

test('the later edit of a profile setting wins, whenever either device edited its other settings', () => {
  const key = 'profileSettings-636172'
  const old = { key, value: { hideComments: false, preferredCaptionLocale: 'en' }, updatedAt: 10 }
  // This device chose French captions at 20 and hid comments at 40; the other
  // device chose German captions at 30.
  const value = { hideComments: true, preferredCaptionLocale: 'fr' }
  const localTimes = { hideComments: 40, preferredCaptionLocale: 20 }
  const local = { key, value, old, localUpdatedAt: 40, localSettingUpdatedAt: id => localTimes[id], now: 50 }
  const german = {
    key,
    value: { hideComments: false, preferredCaptionLocale: 'de' },
    updatedAt: 30,
    settingsUpdatedAt: { hideComments: 10, preferredCaptionLocale: 30 },
  }
  const entry = mergeProfileSettingsEntry({ ...local, remoteEntry: german })
  assert.deepEqual(entry.value, { hideComments: true, preferredCaptionLocale: 'de' })
  assert.deepEqual(entry.settingsUpdatedAt, { hideComments: 40, preferredCaptionLocale: 30 })
  assert.equal(entry.updatedAt, 40)

  // The same when this device synced first: the other device's later caption
  // language wins over the server entry's later edit time.
  const french = { key, value, updatedAt: 40, settingsUpdatedAt: localTimes }
  const other = mergeProfileSettingsEntry({
    key,
    value: german.value,
    old,
    remoteEntry: french,
    localUpdatedAt: 30,
    localSettingUpdatedAt: id => ({ preferredCaptionLocale: 30 })[id],
    now: 50,
  })
  assert.deepEqual(other.value, { hideComments: true, preferredCaptionLocale: 'de' })
  assert.deepEqual(other.settingsUpdatedAt, { hideComments: 40, preferredCaptionLocale: 30 })
})

test('a profile setting that went back to the shared value keeps its edit time', () => {
  const key = 'profileSettings-636172'
  const old = { key, value: { hideComments: true, hideLiveChat: true }, updatedAt: 10 }
  // The other device used the shared Hide Comments again at 30, and hid live chat at 35.
  const remoteEntry = {
    key,
    value: { hideLiveChat: true, iconPack: 'remix' },
    updatedAt: 35,
    settingsUpdatedAt: { hideComments: 30, hideLiveChat: 10, iconPack: 35 },
  }
  // This device showed comments at 20, before the other device's removal.
  const earlier = mergeProfileSettingsEntry({
    key,
    value: { hideComments: false, hideLiveChat: true },
    old,
    remoteEntry,
    localUpdatedAt: 20,
    localSettingUpdatedAt: id => ({ hideComments: 20 })[id],
    now: 50,
  })
  assert.equal(earlier, remoteEntry)

  // This device used the shared value of Hide Live Chat again at 40, after
  // the other device's last edit, so the removal reaches the other devices.
  const removed = mergeProfileSettingsEntry({
    key,
    value: { hideComments: false },
    old,
    remoteEntry,
    localUpdatedAt: 40,
    localSettingUpdatedAt: id => ({ hideComments: 20, hideLiveChat: 40 })[id],
    now: 50,
  })
  assert.deepEqual(removed.value, { iconPack: 'remix' })
  assert.deepEqual(removed.settingsUpdatedAt, { hideComments: 30, hideLiveChat: 40, iconPack: 35 })
})

test('profile settings synced without edit times of their own count as edited with the whole entry', () => {
  const key = 'profileSettings-636172'
  const old = { key, value: { hideComments: false, preferredCaptionLocale: 'en' }, updatedAt: 10 }
  // An entry from a version that synced no edit times per setting
  const remoteEntry = { key, value: { hideComments: false, preferredCaptionLocale: 'de' }, updatedAt: 30 }
  const value = { hideComments: true, preferredCaptionLocale: 'fr' }
  // Edits this device saved before it recorded them per setting count as edited with the profile's settings.
  const later = mergeProfileSettingsEntry({ key, value, old, remoteEntry, localUpdatedAt: 40, now: 50 })
  assert.deepEqual(later.value, value)
  assert.deepEqual(later.settingsUpdatedAt, { hideComments: 40, preferredCaptionLocale: 40 })

  const entry = mergeProfileSettingsEntry({
    key, value, old, remoteEntry, localUpdatedAt: 40, localSettingUpdatedAt: id => ({ hideComments: 40, preferredCaptionLocale: 20 })[id], now: 50,
  })
  assert.deepEqual(entry.value, { hideComments: true, preferredCaptionLocale: 'de' })
  assert.deepEqual(entry.settingsUpdatedAt, { hideComments: 40, preferredCaptionLocale: 30 })
})

test('hidden channels added and removed on two devices before they sync are all kept', () => {
  const channel = (name, preferredName = '') => ({ name, preferredName })
  const old = { key: 'channelsHidden', value: JSON.stringify([channel('UC-a'), channel('UC-b')]), updatedAt: 10 }
  // The other device hid C and unhid A; this device fetched B's name, hid D, and unhid nothing.
  const remoteEntry = { key: 'channelsHidden', value: JSON.stringify([channel('UC-b'), channel('UC-c')]), updatedAt: 30 }
  const value = JSON.stringify([channel('UC-a'), channel('UC-b', 'Channel B'), channel('UC-d')])
  const entry = mergeSettingListEntry({ key: 'channelsHidden', value, old, remoteEntry, localUpdatedAt: 20, now: 40 })
  assert.deepEqual(JSON.parse(entry.value), [channel('UC-b', 'Channel B'), channel('UC-c'), channel('UC-d')])
  assert.ok(entry.updatedAt >= remoteEntry.updatedAt, 'The merged list must replace the server list on other devices')

  const unchanged = mergeSettingListEntry({ key: 'channelsHidden', value: old.value, old, remoteEntry, now: 40 })
  assert.equal(unchanged, remoteEntry, 'An unedited list must take the server list')

  const firstSync = mergeSettingListEntry({
    key: 'forbiddenTitles',
    value: '["local"]',
    old: undefined,
    remoteEntry: { key: 'forbiddenTitles', value: '["remote"]', updatedAt: 30 },
    now: 40,
  })
  assert.deepEqual(JSON.parse(firstSync.value), ['remote', 'local'], 'A first sync must keep both devices\' items')
})

test('settings saved for different channels on two devices before they sync are all kept, and the later edit of one channel wins', () => {
  for (const [key, first, second, third] of [
    ['channelPlaybackSpeeds', 1.5, 2, 1], ['channelVideoQualities', '720', '1080', '360'],
    ['channelAudioTracks', 'original', 'de-DE', 'es-US'], ['channelSubtitlesStates', true, false, null],
    ['channelVolumeBoosts', 1.5, 2, 1],
  ]) {
    const merge = (value, old, localUpdatedAt) => mergeSettingListEntry({ key, value: JSON.stringify(value), old, remoteEntry, localUpdatedAt, now: 50 })
    const synced = { 'UC-a': first, 'UC-b': first, 'UC-c': first, 'UC-both': first, 'UC-forgotten': first }
    const old = { key, value: JSON.stringify(synced), updatedAt: 10 }
    // The other device saved D, forgot B, and changed C. This one saved E and changed A.
    // Both changed the same channel, and one that this device forgot.
    const remote = { 'UC-a': first, 'UC-c': second, 'UC-d': second, 'UC-both': second, 'UC-forgotten': second }
    const remoteEntry = { key, value: JSON.stringify(remote), updatedAt: 30 }
    const local = { 'UC-a': second, 'UC-b': first, 'UC-c': first, 'UC-both': third, 'twitch:e': second }
    const kept = { 'UC-a': second, 'UC-c': second, 'UC-d': second, 'twitch:e': second }

    const earlier = merge(local, old, 20)
    assert.deepEqual(JSON.parse(earlier.value), { ...kept, 'UC-both': second, 'UC-forgotten': second })
    assert.ok(earlier.updatedAt >= remoteEntry.updatedAt, 'The merged values must replace the server values on other devices')
    assert.deepEqual(JSON.parse(merge(local, old, 40).value), { ...kept, 'UC-both': third })
    assert.equal(merge(synced, old), remoteEntry, 'Unedited values must take the server values')

    // A first sync keeps the channels of both devices, and the server's value of a shared one
    assert.deepEqual(JSON.parse(merge({ 'UC-a': third, 'UC-e': first }).value), { ...remote, 'UC-e': first })
  }
})

test('a feed\'s notification bell turned on before syncing survives a feed followed on another device', () => {
  const feed = (url, notifications) => ({ url, title: url, ...(notifications ? { notifications } : {}) })
  const old = { key: 'followedRssFeeds', value: [feed('https://a.example/rss')], updatedAt: 10 }
  // The other device, which may predate the bell, followed B; this device turned on A's bell.
  const remoteEntry = { key: 'followedRssFeeds', value: [feed('https://a.example/rss'), feed('https://b.example/rss')], updatedAt: 30 }
  const value = [feed('https://a.example/rss', true)]
  const entry = mergeSettingListEntry({ key: 'followedRssFeeds', value, old, remoteEntry, localUpdatedAt: 20, now: 40 })
  assert.deepEqual(entry.value, [feed('https://a.example/rss', true), feed('https://b.example/rss')])

  // and turning it off on the other device reaches this one
  const synced = { key: 'followedRssFeeds', value: entry.value, updatedAt: 40 }
  const turnedOff = { key: 'followedRssFeeds', value: [feed('https://a.example/rss'), feed('https://b.example/rss')], updatedAt: 50 }
  assert.equal(mergeSettingListEntry({ key: 'followedRssFeeds', value: synced.value, old: synced, remoteEntry: turnedOff, now: 60 }), turnedOff)
})

test('a channel name fetched on one device keeps the notification bell changed on the other', () => {
  const channel = (name, notifications) => ({ platform: 'twitch', id: '1', name, ...(notifications ? { notifications } : {}) })
  const old = { key: 'followedChannels', value: [channel('Old')], updatedAt: 10 }
  // The other device muted the channel; this one fetched its new name
  const remoteEntry = { key: 'followedChannels', value: [channel('Old', [])], updatedAt: 20 }
  const entry = mergeSettingListEntry({ key: 'followedChannels', value: [channel('New')], old, remoteEntry, localUpdatedAt: 30, now: 40 })
  assert.deepEqual(entry.value, [channel('New', [])])

  // and a bell set back to its default here drops the field on the server's copy
  const synced = { key: 'followedChannels', value: [channel('Old', ['live', 'clips'])], updatedAt: 10 }
  const renamed = { key: 'followedChannels', value: [channel('New', ['live', 'clips'])], updatedAt: 20 }
  const reset = mergeSettingListEntry({ key: 'followedChannels', value: [channel('Old')], old: synced, remoteEntry: renamed, localUpdatedAt: 30, now: 40 })
  assert.deepEqual(reset.value, [channel('New')])
})

test('timestamp notes taken, edited and deleted on two devices before they synced are all kept', () => {
  const note = (id, text, updatedAt = 1) => ({ id, videoId: 'v', text, seconds: 1, createdAt: 1, updatedAt })
  const old = { key: 'timestampNotes', value: [note('a', 'a'), note('b', 'b'), note('c', 'c'), note('f', 'f'), note('g', 'g')], updatedAt: 10 }
  // The other device added d, edited b, f and g and deleted c
  const remoteEntry = {
    key: 'timestampNotes',
    value: [note('a', 'a'), note('b', 'remote b', 20), note('f', 'remote f', 25), note('g', 'remote g', 21), note('d', 'd')],
    updatedAt: 25,
  }
  // This device added e, edited a, f and g and deleted b
  const value = [note('a', 'local a', 30), note('c', 'c'), note('f', 'local f', 22), note('g', 'local g', 23), note('e', 'e')]
  const entry = mergeSettingListEntry({ key: 'timestampNotes', value, old, remoteEntry, localUpdatedAt: 30, now: 40 })
  // Of a note edited on both devices, the later edit stays
  assert.deepEqual(entry.value.map(({ id, text }) => `${id}:${text}`), ['a:local a', 'f:remote f', 'g:local g', 'd:d', 'e:e'])

  // Without a synced copy of a note both devices have, its later edit stays too
  const unsynced = mergeSettingListEntry({ key: 'timestampNotes', value, old: { ...old, value: [] }, remoteEntry, localUpdatedAt: 30, now: 40 })
  assert.deepEqual(unsynced.value.map(({ id, text }) => `${id}:${text}`), ['a:local a', 'b:remote b', 'f:remote f', 'g:local g', 'd:d', 'c:c', 'e:e'])

  // A first sync uploads the notes of this device
  const firstSync = mergeSettingListEntry({ key: 'timestampNotes', value, old: undefined, remoteEntry: undefined, localUpdatedAt: 30, now: 40 })
  assert.deepEqual(firstSync, { key: 'timestampNotes', value, updatedAt: 40 })

  // A sync that overlapped this device's last one uploaded an older copy of a
  // note this device synced since, which must not take back its edit
  const synced = { key: 'timestampNotes', value: [note('a', 'new a', 30)], updatedAt: 30 }
  const stale = { key: 'timestampNotes', value: [note('a', 'old a', 20), note('d', 'd')], updatedAt: 31 }
  const afterOverlap = mergeSettingListEntry({ key: 'timestampNotes', value: synced.value, old: synced, remoteEntry: stale, localUpdatedAt: 30, now: 40 })
  assert.deepEqual(afterOverlap.value.map(({ id, text }) => `${id}:${text}`), ['a:new a', 'd:d'])
  assert.ok(afterOverlap.updatedAt >= stale.updatedAt, 'The kept edit must replace the older copy on the server')
})

test('groups and members edited on two devices before they sync are all kept', () => {
  const key = 'subscriptionGroups'
  const old = {
    key,
    value: [
      { id: 'news', name: 'News', channelIds: ['a', 'b'] },
      { id: 'music', name: 'Music', channelIds: ['c'] },
      { id: 'old', name: 'Old', channelIds: ['d'] },
    ],
    updatedAt: 10,
  }
  // The other device renamed News, added E to it, removed C from Music, and deleted Old.
  const remoteEntry = {
    key,
    value: [
      { id: 'news', name: 'Headlines', channelIds: ['a', 'b', 'e'] },
      { id: 'music', name: 'Music', channelIds: [] },
    ],
    updatedAt: 30,
  }
  // This device removed A from News, renamed Music and gave it an icon, and created Games.
  const value = [
    { id: 'news', name: 'News', channelIds: ['b'] },
    { id: 'music', name: 'Songs', channelIds: ['c'], icon: 'music' },
    { id: 'old', name: 'Old', channelIds: ['d', 'f'] },
    { id: 'games', name: 'Games', channelIds: ['g'] },
  ]
  const entry = mergeSettingListEntry({ key, value, old, remoteEntry, localUpdatedAt: 20, now: 40 })
  assert.deepEqual(entry.value, [
    { id: 'news', name: 'Headlines', channelIds: ['b', 'e'] },
    { id: 'music', name: 'Songs', channelIds: [], icon: 'music' },
    { id: 'games', name: 'Games', channelIds: ['g'] },
  ])
  assert.ok(entry.updatedAt >= remoteEntry.updatedAt, 'The merged groups must replace the server ones on other devices')

  // When both devices renamed the same group, the later edit wins.
  const renamed = [{ id: 'news', name: 'Daily', channelIds: ['a', 'b'] }, ...old.value.slice(1)]
  assert.equal(mergeSettingListEntry({ key, value: renamed, old, remoteEntry, localUpdatedAt: 35, now: 40 }).value[0].name, 'Daily')
  assert.equal(mergeSettingListEntry({ key, value: renamed, old, remoteEntry, localUpdatedAt: 20, now: 40 }).value[0].name, 'Headlines')

  assert.equal(mergeSettingListEntry({ key, value: old.value, old, remoteEntry, now: 40 }), remoteEntry, 'Unedited groups must take the server ones')
})

test('a reorder of pins on one device survives the other device\'s pin', () => {
  const key = 'pinnedPlaylistIds'
  const old = { key, value: ['a', 'b', 'c'], updatedAt: 10 }
  // The other device pinned D; this device moved C to the top.
  const remoteEntry = { key, value: ['a', 'b', 'c', 'd'], updatedAt: 30 }
  const entry = mergeSettingListEntry({ key, value: ['c', 'a', 'b'], old, remoteEntry, localUpdatedAt: 20, now: 40 })
  assert.deepEqual(entry.value, ['c', 'a', 'b', 'd'])
})
