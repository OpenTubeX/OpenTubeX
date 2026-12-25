import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { load as loadYaml } from 'js-yaml'

import {
  SETTINGS_SEARCH_EXCLUDED_MESSAGE_PATHS,
  SETTINGS_SEARCH_SOURCES,
  SETTINGS_SEARCH_SELECT_GROUP_LABELS,
  SETTINGS_SEARCH_SUBPAGE_TITLES,
} from '../../src/renderer/helpers/settings-search-config.js'
import { getSettingsCategories } from '../../src/renderer/helpers/settingsCategories.js'
import {
  createSettingsSearchIndex,
  findSettingsSearchTab,
  findSettingsSearchTarget,
  normalizeSettingsSearchText,
  searchSettings,
  settingsSearchDetailsMatch,
  splitSettingsSearchLabel,
} from '../../src/renderer/helpers/settingsSearch.js'

const locale = loadYaml(await readFile(
  new URL('../../static/locales/en-US.yaml', import.meta.url),
  'utf8'
))
const getAtPath = (value, path) => path.split('.').reduce((nested, key) => nested?.[key], value)

test('settings search paths match the canonical locale structure', () => {
  for (const sources of Object.values(SETTINGS_SEARCH_SOURCES)) {
    for (const source of sources) {
      const messages = getAtPath(locale, source.key)
      assert.equal(typeof messages, 'object', `${source.key} must resolve to an object`)

      for (const key of [...source.include ?? [], ...source.exclude ?? []]) {
        assert.notEqual(getAtPath(messages, key), undefined, `${source.key}.${key} must exist`)
      }

      for (const [groupPath, retainedKeys] of Object.entries(
        SETTINGS_SEARCH_SELECT_GROUP_LABELS[source.type] ?? {}
      )) {
        const group = groupPath === '' ? messages : getAtPath(messages, groupPath)
        const fullGroupPath = [source.key, groupPath].filter(Boolean).join('.')
        assert.equal(typeof group, 'object', `${fullGroupPath} must resolve to an object`)
        for (const retainedKey of retainedKeys) {
          assert.ok(
            Object.hasOwn(group, retainedKey),
            `${fullGroupPath}.${retainedKey} must exist`
          )
        }
      }

      for (const excludedPath of SETTINGS_SEARCH_EXCLUDED_MESSAGE_PATHS[source.type] ?? []) {
        assert.notEqual(
          getAtPath(messages, excludedPath),
          undefined,
          `${source.key}.${excludedPath} must exist`
        )
      }
    }
  }
})

test('settings search results open categories, tabs and subpages that exist', () => {
  const categories = getSettingsCategories({
    supportsDownloads: true,
    supportsYouTubeAccount: true,
    showTwitchAccount: true,
    showOdyseeAccount: true,
    supportsExternalSoftware: true,
    supportsTabs: true,
  })
  for (const [type, sources] of Object.entries(SETTINGS_SEARCH_SOURCES)) {
    const category = categories.find(candidate => candidate.type === type)
    assert.ok(category, `${type} must be a settings category`)
    const tabs = category.tabs?.map(({ id }) => id) ?? []
    for (const source of sources) {
      if (source.tab) {
        assert.ok(tabs.includes(source.tab), `${type} must have the ${source.tab} tab of ${source.key}`)
      }
      if (source.subpage) {
        assert.ok(Object.hasOwn(SETTINGS_SEARCH_SUBPAGE_TITLES, source.subpage), `${source.subpage} must have a title`)
      }
    }
  }
})

test('settings search lists notification headings only where their sections show', () => {
  const sections = [{ type: 'general', title: 'General', description: '' }]
  const labels = (notificationMode, platform) => createSettingsSearchIndex({
    sections,
    tm: path => getAtPath(locale, path),
    store: {
      getters: new Proxy({ getNotificationMode: notificationMode }, { get: (target, key) => target[key] ?? false })
    },
    supportsLocalApi: true,
    ...platform,
  }).get('general').map(({ label }) => label)
  const headings = locale.Settings['General Settings'].Sections
  const desktop = { usingElectron: true }
  const web = { usingElectron: false, isCapacitor: false }

  assert.ok(labels('system', desktop).includes(headings['System Notifications']))
  assert.ok(labels('system', desktop).includes(headings['Notify About']))
  assert.ok(!labels('off', desktop).includes(headings['Notify About']))
  assert.ok(!labels('system', web).includes(headings['System Notifications']))
  // The web app notifies about inactive channels in the app, whatever the mode.
  assert.ok(labels('off', web).includes(headings['Notify About']))
})

test('shared settings search index includes only settings available on this platform', () => {
  const store = {
    getters: new Proxy({
      getBaseTheme: 'dark',
      getDefaultCaptionSettings: '{}',
      getSystemDarkTheme: 'dark',
      getSystemLightTheme: 'light',
    }, {
      get(target, key) {
        return target[key] ?? false
      }
    })
  }
  const sections = [{
    type: 'appearance',
    title: locale.Settings.Categories.Appearance,
    description: locale.Settings.Categories['Appearance Description'],
  }]
  const options = {
    sections,
    tm: path => getAtPath(locale, path),
    store,
    supportsLocalApi: true,
    isMac: false,
    isLinuxWayland: false,
    systemUsesDarkTheme: true,
  }

  const desktopValues = createSettingsSearchIndex({
    ...options,
    usingElectron: true,
  }).get('appearance')
  const webValues = createSettingsSearchIndex({
    ...options,
    usingElectron: false,
    isCapacitor: false,
  }).get('appearance')
  const mobileValues = createSettingsSearchIndex({
    ...options,
    usingElectron: false,
    isCapacitor: true,
  }).get('appearance')

  assert.ok(desktopValues.some(({ label }) => label === locale.Settings['General Settings']['Thumbnail Previews']))
  assert.ok(desktopValues.some(({ label }) => label === 'Navigation'))
  assert.ok(desktopValues.some(({ label }) => label === 'Interface scale'))
  assert.ok(!webValues.some(({ label }) => label === 'Interface scale'))
  assert.ok(mobileValues.some(({ label }) => label === 'Mobile layout'))
  assert.ok(mobileValues.some(({ label }) => label === locale.Settings['Theme Settings'].Font['App Font']))
  assert.ok(mobileValues.some(({ label }) => label === locale.Settings['Theme Settings']['Move Settings to App Header']))
  assert.ok(mobileValues.some(({ label }) => label === locale.Settings['Theme Settings']['UI Scale']))
  const mobileSearchLabel = locale.Settings['Theme Settings']['Always Show Mobile Search Bar']
  assert.ok(mobileValues.some(({ label }) => label === mobileSearchLabel))
  assert.ok(!desktopValues.some(({ label }) => label === mobileSearchLabel))
  assert.ok(!webValues.some(({ label }) => label === mobileSearchLabel))
  const historyButtonsLabel = locale.Settings['General Settings'].Navigation['Phone History Buttons']['Phone History Buttons']
  const mobileTabletValues = createSettingsSearchIndex({
    ...options,
    usingElectron: false,
    isCapacitor: true,
    capacitorTabletLayout: true,
  }).get('appearance')
  assert.ok(mobileValues.some(({ label }) => label === historyButtonsLabel))
  assert.ok(!mobileTabletValues.some(({ label }) => label === historyButtonsLabel))
  assert.ok(!desktopValues.some(({ label }) => label === historyButtonsLabel))

  // The tab and in-app notification settings moved from Appearance to General.
  const mobileGeneralValues = createSettingsSearchIndex({
    ...options,
    sections: [{ type: 'general', title: 'General', description: '' }],
    usingElectron: false,
    isCapacitor: true,
  }).get('general')
  assert.ok(mobileGeneralValues.some(({ label, tab }) => label === 'Tab width' && tab === 'tabs'))
  assert.ok(mobileGeneralValues.some(({ label, tab }) => label === 'Show tab icons' && tab === 'tabs'))
  assert.ok(!mobileGeneralValues.some(({ label }) => label === 'Show progress as notification'))
  assert.ok(!mobileValues.some(({ label }) => label === 'Tab width'))

  // Backups and settings that only show on some platforms or in some layouts
  const labels = (type, platform, getters = {}) => createSettingsSearchIndex({
    ...options,
    sections: [{ type, title: type, description: '' }],
    store: { getters: new Proxy(getters, { get: (target, key) => target[key] ?? store.getters[key] }) },
    ...platform,
  }).get(type).map(({ label }) => label)
  const desktop = { usingElectron: true }
  const mobile = { usingElectron: false, isCapacitor: true }
  const web = { usingElectron: false }
  const data = locale.Settings['Data Settings']
  for (const label of [data['Export backup'], data['Import backup'], data['Import YouTube Takeout ZIP']]) {
    for (const platform of [desktop, mobile, web]) assert.ok(labels('data', platform).includes(label), label)
  }
  assert.ok(labels('data', desktop).includes(data['Open Profile Directory']))
  assert.ok(!labels('data', mobile).includes(data['Open Profile Directory']))
  const theme = locale.Settings['Theme Settings']
  const player = locale.Settings['Player Settings']
  for (const [type, label, shown, hidden] of [
    ['appearance', theme['Use Custom Title Bar'], desktop, web],
    ['appearance', theme['Click Scrollbar Track to Scroll'], web, mobile],
    ['playback', player['Automatically Open Chapters'], web, mobile],
    ['playback', player['Keep Playing After Leaving Video'], mobile, web],
  ]) {
    assert.ok(labels(type, shown).includes(label), label)
    assert.ok(!labels(type, hidden).includes(label), label)
  }
  for (const [type, label] of [
    ['subscriptions', locale.Settings['Subscription Settings']['Pin Header While Scrolling']],
    ['playback', player['Loop Shorts']],
    ['playback', player['Autoplay Next Short']],
  ]) {
    assert.ok(labels(type, desktop, { getUseCustomShortsPlayer: true }).includes(label), label)
    assert.ok(!labels(type, desktop, { getUseCustomShortsPlayer: true, getTvLayout: true }).includes(label), label)
  }
})

test('settings search results retain their source tab', () => {
  const store = {
    getters: new Proxy({}, {
      get() {
        return false
      }
    })
  }
  const values = createSettingsSearchIndex({
    sections: [{
      type: 'data',
      title: locale.Settings['Data Settings']['Data And Storage'],
      description: locale.Settings.Categories['Data And Storage Description'],
    }],
    tm: path => getAtPath(locale, path),
    store,
    usingElectron: true,
    supportsLocalApi: true,
    isMac: false,
    isLinuxWayland: false,
    systemUsesDarkTheme: true,
  }).get('data')

  const searchHistory = values.filter(({ label }) => label === 'Search history')
  assert.equal(searchHistory.length, 1)
  assert.equal(findSettingsSearchTab(searchHistory[0]), 'data')

  const networkCache = values.find(({ label }) => label === 'Network cache')
  assert.equal(findSettingsSearchTab(networkCache), 'storage')
})

test('distraction free search results open the tab of their setting', () => {
  const store = { getters: new Proxy({}, { get: () => false }) }
  const values = createSettingsSearchIndex({
    sections: [{ type: 'focus', title: 'Focus', description: '' }],
    tm: path => getAtPath(locale, path),
    store,
    usingElectron: true,
    supportsLocalApi: true,
    isMac: false,
    isLinuxWayland: false,
    systemUsesDarkTheme: true,
  }).get('focus')
  const tabOf = label => findSettingsSearchTab(values.find(match => match.label === label))

  assert.equal(tabOf('Hide video views'), 'distraction')
  assert.equal(tabOf('Digital wellbeing'), 'wellbeing')
  assert.equal(tabOf('Daily watch time limit'), 'wellbeing')
  assert.equal(tabOf('Silence upload notifications at bedtime'), 'wellbeing')
  assert.equal(tabOf('Count watch time from'), 'wellbeing')
  assert.equal(tabOf("When it's time for a break"), 'wellbeing')
  assert.equal(tabOf('Hide unsubscribe button'), 'parental')
  assert.equal(values.filter(match => match.label === 'Digital wellbeing').length, 1)
  // Select options are not settings of their own.
  assert.equal(values.some(match => match.label === 'Pause playback'), false)
  // The player's hide delays and paused interface live in Playback.
  assert.equal(values.some(match => match.label === 'Hide controls during playback after'), false)
  const playback = createSettingsSearchIndex({
    sections: [{ type: 'playback', title: 'Playback', description: '' }],
    tm: path => getAtPath(locale, path),
    store,
    usingElectron: true,
    supportsLocalApi: true,
    isMac: false,
    isLinuxWayland: false,
    systemUsesDarkTheme: true,
  }).get('playback')
  assert.ok(playback.some(match => match.label === 'Hide controls during playback after'))
  assert.ok(playback.some(match => match.label === 'Show the actions in the bottom right'))
})

for (const [platform, usingElectron, isCapacitor] of [
  ['mobile', false, true],
]) {
  test(`${platform} general settings search matches tab support`, () => {
    const entries = createSettingsSearchIndex({
      sections: [{ type: 'general', title: 'General', description: '' }],
      tm: path => getAtPath(locale, path),
      store: { getters: { getTabsEnabled: true } },
      usingElectron,
      isCapacitor,
    }).get('general')
    for (const path of [
      'New Tab Position.New Tab Position',
      'Tab Close Focus.Tab Close Focus',
      'Startup Behavior.Startup Behavior',
    ]) {
      const label = getAtPath(locale, `Settings.General Settings.${path}`)
      assert.equal(entries.some(entry => entry.label === label), usingElectron || isCapacitor, label)
    }
    assert.equal(entries.some(entry => entry.label === 'Enable tabs'), isCapacitor)
  })
}

for (const [platform, usingElectron, isCapacitor] of [
  ['desktop', true, false],
]) {
  test(`${platform} privacy search matches navigation history setting visibility`, () => {
    const entries = createSettingsSearchIndex({
      sections: [{ type: 'privacy', title: 'Privacy', description: '' }],
      tm: path => getAtPath(locale, path),
      store: { getters: {} },
      usingElectron,
      isCapacitor,
    }).get('privacy')
    assert.equal(entries.some(({ label }) => label === 'Remember the back and forward history of tabs'), usingElectron || isCapacitor)
  })
}

test('settings search retains the subpage containing each control', () => {
  const values = createSettingsSearchIndex({
    sections: [
      { type: 'appearance', title: 'Appearance', description: '' },
      { type: 'playback', title: 'Playback', description: '' },
      { type: 'subscriptions', title: 'Subscriptions', description: '' }
    ],
    tm: path => getAtPath(locale, path),
    store: { getters: { getUseQuickPlaybackSpeedBar: true, getBaseTheme: 'system', getCustomThemes: [] } },
    usingElectron: true,
  })
  for (const [section, label, subpage, subpageTab] of [
    ['appearance', 'Show active subscriptions in sidebar', 'customize-navigation', undefined],
    ['appearance', 'Hide bottom navigation bar when scrolling down', 'customize-navigation', undefined],
    ['appearance', 'Bottom navigation bar labels', 'customize-navigation', undefined],
    ['appearance', 'Add item', 'customize-navigation', undefined],
    ['appearance', 'Customize navigation', 'customize-navigation', undefined],
    ['appearance', 'Add setting', 'customize-quick-settings', undefined],
    ['playback', 'Customize player', 'customize-player', undefined],
    ['playback', 'Customize control bar', 'customize-player', 'controlBar'],
    ['playback', 'Add action', 'customize-player', 'fullscreenActions'],
    ['subscriptions', 'Subscription tabs', 'customize-subscription-tabs', undefined],
    ['appearance', 'Theme and colors', undefined, undefined],
    ['appearance', 'Light theme', 'theme', undefined],
    ['playback', 'Add playback speed', 'quick-playback-speed', undefined],
    ['playback', 'Default playback speed', undefined, undefined]
  ]) {
    const match = values.get(section).find(match => match.label === label)
    assert.ok(match, label)
    assert.equal(match.subpage, subpage, label)
    assert.equal(match.subpageTab, subpageTab, label)
  }
})

test('activity links retain search tabs and subpages and reject unavailable or ambiguous labels', () => {
  const match = { label: 'Playback Speed', tab: 'player', subpage: 'quick-playback-speed' }
  const index = new Map([
    ['playback', [{ label: 'Player' }, match, { label: 'Auto Update' }]],
    ['general', [{ label: 'Auto Update' }]],
  ])
  assert.deepEqual(findSettingsSearchTarget(index, ['Playback Speed', 'Auto Update']), { section: 'playback', match })
  assert.equal(findSettingsSearchTarget(index, ['Unavailable setting']), null)
  assert.equal(findSettingsSearchTarget(index, ['Auto Update']), null)
  assert.equal(findSettingsSearchTarget(index, []), null)
  assert.deepEqual(findSettingsSearchTarget(index, ['Playback Speed', 'Auto Update'], 'defaultPlayback'), {
    section: 'playback', match: { ...match, settingKey: 'defaultPlayback' }
  })
})

test('subscription activity resolves to its control even with a partially translated Channel group', () => {
  const index = createSettingsSearchIndex({
    sections: [{ type: 'subscriptions', title: 'Subscription', description: '' }],
    tm: path => path === 'Channel' ? {} : getAtPath(locale, path),
    store: { getters: {} },
    usingElectron: true,
  })
  assert.deepEqual(findSettingsSearchTarget(index, ['Subscription settings'], 'subscriptionChannelSettings'), {
    section: 'subscriptions', match: { label: 'Subscription settings', tab: 'channels', settingKey: 'subscriptionChannelSettings' },
  })
})

test('settings search finds the share menu playlist only in the mobile apps', () => {
  const label = getAtPath(locale, 'Settings.General Settings.Share Menu Playlist')
  for (const [isCapacitor, isIos, found] of [[true, false, true], [true, true, true], [false, false, false]]) {
    const entries = createSettingsSearchIndex({
      sections: [{ type: 'general', title: 'General', description: '' }],
      tm: path => getAtPath(locale, path),
      store: { getters: {} },
      usingElectron: !isCapacitor,
      isCapacitor,
      isIos,
    }).get('general')
    assert.equal(entries.some(entry => entry.label === label), found)
  }
})

test('related settings links each open one setting on desktop', async () => {
  const { RELATED_SETTINGS } = await import('../../src/renderer/helpers/relatedSettings.js')
  const store = {
    getters: new Proxy({
      getBaseTheme: 'dark',
      getDefaultCaptionSettings: '{}',
      getNotificationMode: 'systemAndInApp',
      getEnableDownloads: true,
      getTabsEnabled: true,
      getChannelsHiddenParsed: [],
      getVideosHiddenParsed: [],
      getForbiddenTitlesParsed: [],
      getCustomThemes: [],
    }, {
      get(target, key) {
        return target[key] ?? false
      }
    })
  }
  const index = createSettingsSearchIndex({
    sections: Object.keys(SETTINGS_SEARCH_SOURCES).map(type => ({ type, title: type, description: type })),
    tm: path => getAtPath(locale, path),
    store,
    usingElectron: true,
    supportsLocalApi: true,
    isMac: false,
    isLinuxWayland: false,
    systemUsesDarkTheme: true,
  })

  for (const [topic, links] of Object.entries(RELATED_SETTINGS)) {
    for (const { key, settingKey } of links) {
      // The YouTube account settings only show once signed in.
      if (key.startsWith('Settings.YouTube Account Settings.')) continue
      const label = getAtPath(locale, key)
      assert.equal(typeof label, 'string', `${key} must exist`)
      assert.notEqual(findSettingsSearchTarget(index, [label], settingKey), null, `${topic}: ${label}`)
    }
  }

  // Sync names the stored value of an inverted switch, which finds the switch by its setting.
  const { SYNC_SETTING_LABELS } = await import('../../src/renderer/helpers/sync-setting-labels.js')
  const syncLabel = getAtPath(locale, SYNC_SETTING_LABELS.alwaysShowNavigationBar)
  assert.equal(
    findSettingsSearchTarget(index, [syncLabel], 'alwaysShowNavigationBar')?.match.label,
    getAtPath(locale, 'Settings.General Settings.Navigation.Hide Navigation Bar On Scroll')
  )
})

test('settings search finds settings by the start of words in their descriptions and keywords', () => {
  const store = { getters: new Proxy({}, { get: () => false }) }
  const values = createSettingsSearchIndex({
    sections: [{ type: 'add-ons', title: 'Add-ons', description: '' }],
    tm: path => getAtPath(locale, path),
    store,
    usingElectron: true,
    supportsLocalApi: true,
    isMac: false,
    isLinuxWayland: false,
  }).get('add-ons')
  const matching = query => values
    .filter(({ details }) => details !== undefined &&
      settingsSearchDetailsMatch(normalizeSettingsSearchText(details, 'en-US'), normalizeSettingsSearchText(query, 'en-US')))
    .map(({ label }) => label)

  const sponsorBlock = locale.Settings['SponsorBlock Settings']['Enable SponsorBlock']
  // A keyword, and a word from a description
  assert.ok(matching('Ads').includes(sponsorBlock))
  assert.ok(matching('clickbait').includes(locale.Settings['SponsorBlock Settings'].UseDeArrowTitles))
  // The middle of a word, such as in "downloads", finds nothing.
  assert.ok(!matching('oads').includes(sponsorBlock))
  assert.equal(settingsSearchDetailsMatch('saves downloads', 'ads'), false)
  assert.equal(settingsSearchDetailsMatch('dark mode, light mode', 'light mo'), true)
  // A select's description in its group, and a slider's sibling tooltip
  const playback = createSettingsSearchIndex({
    sections: [{ type: 'playback', title: 'Playback', description: '' }],
    tm: path => getAtPath(locale, path),
    store,
    usingElectron: true,
    supportsLocalApi: true,
  }).get('playback')
  const playbackMatching = query => playback
    .filter(({ details }) => details !== undefined && settingsSearchDetailsMatch(normalizeSettingsSearchText(details, 'en-US'), query))
    .map(({ label }) => label)
  assert.ok(playbackMatching('lower video quality').includes(locale.Settings['Player Settings']['Data Saver']['Data Saver']))
  assert.ok(playbackMatching('past the current position').includes(locale.Settings['Player Settings'].Buffering['Buffer Ahead']))
  // Scripts without spaces between words match anywhere, even after keywords
  assert.equal(settingsSearchDetailsMatch('深色模式 夜间模式', '间模'), true)
})

test('settings search leaves out settings their switch in the same section hides', () => {
  const index = getters => createSettingsSearchIndex({
    sections: [{ type: 'playback', title: 'Playback', description: '' }],
    tm: path => getAtPath(locale, path),
    store: { getters },
    usingElectron: true,
    supportsLocalApi: true,
    isMac: false,
    isLinuxWayland: false,
  }).get('playback').map(({ label }) => label)
  const defaultVolume = locale.Settings['Player Settings']['Default Volume']
  assert.ok(!index({ getRememberVolume: true }).includes(defaultVolume))
  assert.ok(index({ getRememberVolume: false }).includes(defaultVolume))
  // The switch that shows them stays searchable, even under a shared label.
  const ambientModeStrength = locale.Settings['Player Settings']['Ambient Mode Strength']
  assert.ok(index({ getAmbientMode: false }).includes(locale.Global['Ambient Mode']))
  assert.ok(!index({ getAmbientMode: false }).includes(ambientModeStrength))
  assert.ok(index({ getAmbientMode: true }).includes(ambientModeStrength))
})

test('settings search ranks every matching setting and leaves out text that names none', () => {
  const store = {
    getters: new Proxy({ getBaseTheme: 'dark', getCustomThemes: [], getDisabledPlatforms: [] }, {
      get: (target, key) => target[key] ?? true
    })
  }
  const sections = Object.keys(SETTINGS_SEARCH_SOURCES).map(type => ({ type, title: type, description: '' }))
  const index = createSettingsSearchIndex({
    sections,
    tm: path => getAtPath(locale, path),
    store,
    usingElectron: true,
    supportsLocalApi: true,
    isLinuxWayland: false,
  })
  const search = query => searchSettings(index, sections, query, 'en-US').map(({ match }) => match.label)

  // A label that contains a shorter matching one still shows, and the labels
  // of each speed in the quick playback speed bar manager name no setting.
  const speed = search('speed')
  assert.ok(speed.includes('Maximum playback speed'))
  assert.ok(speed.includes('Default playback speed'))
  assert.ok(!speed.includes('Playback speed'))
  assert.ok(!speed.includes('Drag to reorder playback speed'))
  // Labels starting with the query come before ones with it later.
  assert.equal(search('playback speed')[0], 'Playback speed steps')
  // The words of a query match in any order.
  assert.deepEqual(search('speed max'), ['Maximum playback speed'])

  // Confirmations, explanations and select options
  const labels = [...index.values()].flat().map(({ label }) => label)
  for (const text of ['Clear the network cache?', 'Calculating…', 'Russian', 'Compact', 'Try again', 'Passwords do not match.']) {
    assert.ok(!labels.includes(text), text)
  }
  // A select's other labels stay.
  assert.ok(labels.includes('Buffer ahead'))
  assert.ok(labels.includes('Minimize to tray'))

  assert.deepEqual(splitSettingsSearchLabel('Maximum playback speed', 'speed max', 'en-US'), [
    { text: 'Max', match: true },
    { text: 'imum playback ', match: false },
    { text: 'speed', match: true }
  ])
  // Prefers the start of a word, and keeps characters that normalizing splits.
  assert.deepEqual(splitSettingsSearchLabel('Größe der Schrift', 'grosse', 'de-DE'), [{ text: 'Größe der Schrift', match: false }])
  assert.deepEqual(splitSettingsSearchLabel('Café cache', 'ca', 'en-US'), [
    { text: 'Ca', match: true },
    { text: 'fé cache', match: false }
  ])
  assert.deepEqual(splitSettingsSearchLabel('Thème', 'the', 'fr-FR'), [
    { text: 'Thè', match: true },
    { text: 'me', match: false }
  ])
})
