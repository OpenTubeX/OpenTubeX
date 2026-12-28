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
import { RELATED_SETTINGS } from '../../src/renderer/helpers/relatedSettings.js'
import { getSettingsCategories } from '../../src/renderer/helpers/settingsCategories.js'
import {
  createSettingsSearchIndex,
  findSettingsSearchTarget,
  normalizeSettingsSearchText,
  searchSettings,
  settingsSearchDetailsMatch,
  splitSettingsSearchLabel,
} from '../../src/renderer/helpers/settingsSearch.js'
import { SYNC_SETTING_LABELS } from '../../src/renderer/helpers/sync-setting-labels.js'

const locale = loadYaml(await readFile(
  new URL('../../static/locales/en-US.yaml', import.meta.url),
  'utf8'
))
const getAtPath = (value, path) => path.split('.').reduce((nested, key) => nested?.[key], value)

const desktop = { usingElectron: true }
const web = { usingElectron: false }
const mobile = { usingElectron: false, isCapacitor: true }

/**
 * The search index of some settings categories, with every setting off that `getters` doesn't have.
 * @param {string[]} types
 * @param {object} [options] other options of `createSettingsSearchIndex` than for the desktop app
 */
function searchIndex(types, { getters = {}, ...options } = {}) {
  return createSettingsSearchIndex({
    sections: types.map(type => ({ type, title: type, description: '' })),
    tm: path => getAtPath(locale, path),
    store: { getters: new Proxy({ getBaseTheme: 'dark', getCustomThemes: [], ...getters }, { get: (target, key) => target[key] ?? false }) },
    ...desktop,
    supportsLocalApi: true,
    ...options,
  })
}

/** The labels of the settings in one category's search index. */
const searchLabels = (type, options) => searchIndex([type], options).get(type).map(({ label }) => label)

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
  const labels = (getNotificationMode, platform) => searchLabels('general', { getters: { getNotificationMode }, ...platform })
  const headings = locale.Settings['General Settings'].Sections

  assert.ok(labels('system', desktop).includes(headings['System Notifications']))
  assert.ok(labels('system', desktop).includes(headings['Notify About']))
  assert.ok(!labels('off', desktop).includes(headings['Notify About']))
  assert.ok(!labels('system', web).includes(headings['System Notifications']))
  // The web app notifies about inactive channels in the app, whatever the mode.
  assert.ok(labels('off', web).includes(headings['Notify About']))
})

test('settings search finds a setting only where it shows', () => {
  const { 'Data Settings': data, 'General Settings': general, 'Player Settings': player, 'Theme Settings': theme } = locale.Settings
  const customShorts = { getUseCustomShortsPlayer: true }
  for (const [type, label, shown, hidden] of [
    ['appearance', 'Mobile layout', [mobile], [desktop, web]],
    ['appearance', theme['UI Scale'], [desktop, mobile], [web]],
    ['appearance', theme['Use Custom Title Bar'], [desktop], [web]],
    ['appearance', locale.Settings['Watch Page Layout'].Customize, [desktop, web, { ...mobile, watchPageLayoutEditor: true }], [mobile]],
    ['appearance', theme['Click Scrollbar Track to Scroll'], [web], [mobile]],
    ['appearance', general.Navigation['Phone History Buttons']['Phone History Buttons'], [mobile], [desktop, { ...mobile, capacitorTabletLayout: true }]],
    ['data', data['Export backup'], [desktop, mobile, web], []],
    ['data', data['Open Profile Directory'], [desktop], [mobile]],
    ['general', 'Enable tabs', [desktop, mobile], [web]],
    ['general', general['New Tab Position']['New Tab Position'], [{ ...mobile, getters: { getTabsEnabled: true } }], [mobile, web]],
    ['privacy', 'Remember the back and forward history of tabs', [desktop], [web]],
    ['playback', player['Automatically Open Chapters'], [web], [mobile]],
    ['playback', player['Keep Playing After Leaving Video'], [mobile, web], []],
    ['playback', player['Loop Shorts'], [{ getters: customShorts }], [{ getters: { ...customShorts, getTvLayout: true } }]],
  ]) {
    for (const options of shown) assert.ok(searchLabels(type, options).includes(label), `${label} with ${JSON.stringify(options)}`)
    for (const options of hidden) assert.ok(!searchLabels(type, options).includes(label), `${label} with ${JSON.stringify(options)}`)
  }
})

test('settings search results open the tab and subpage of their setting', () => {
  const index = searchIndex(['appearance', 'data', 'focus', 'playback'], { getters: { getUseQuickPlaybackSpeedBar: true } })
  for (const [section, label, tab, subpage, subpageTab] of [
    ['data', 'Search history', 'data'],
    ['data', 'Network cache', 'storage'],
    ['focus', 'Digital wellbeing', 'wellbeing'],
    ['appearance', 'Add item', undefined, 'customize-navigation'],
    ['playback', 'Customize control bar', undefined, 'customize-player', 'controlBar'],
    ['playback', 'Add playback speed', undefined, 'quick-playback-speed'],
    ['playback', 'Default playback speed'],
  ]) {
    const matches = index.get(section).filter(match => match.label === label)
    assert.equal(matches.length, 1, label)
    if (tab) assert.equal(matches[0].tab, tab, label)
    assert.equal(matches[0].subpage, subpage, label)
    assert.equal(matches[0].subpageTab, subpageTab, label)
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
  const label = locale.Settings['General Settings']['Share Menu Playlist']
  for (const [options, found] of [[mobile, true], [{ ...mobile, isIos: true }, true], [desktop, false]]) {
    assert.equal(searchLabels('general', options).includes(label), found)
  }
})

test('related settings links each open one setting on desktop', () => {
  const index = searchIndex(Object.keys(SETTINGS_SEARCH_SOURCES), {
    getters: {
      getDefaultCaptionSettings: '{}',
      getNotificationMode: 'systemAndInApp',
      getEnableDownloads: true,
      getTabsEnabled: true,
      getChannelsHiddenParsed: [],
      getVideosHiddenParsed: [],
      getForbiddenTitlesParsed: [],
    },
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
  const syncLabel = getAtPath(locale, SYNC_SETTING_LABELS.alwaysShowNavigationBar)
  assert.equal(
    findSettingsSearchTarget(index, [syncLabel], 'alwaysShowNavigationBar')?.match.label,
    getAtPath(locale, 'Settings.General Settings.Navigation.Hide Navigation Bar On Scroll')
  )
})

test('settings search finds settings by the start of words in their descriptions and keywords', () => {
  const values = searchIndex(['add-ons']).get('add-ons')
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
  const playback = searchIndex(['playback']).get('playback')
  const playbackMatching = query => playback
    .filter(({ details }) => details !== undefined && settingsSearchDetailsMatch(normalizeSettingsSearchText(details, 'en-US'), query))
    .map(({ label }) => label)
  assert.ok(playbackMatching('lower video quality').includes(locale.Settings['Player Settings']['Data Saver']['Data Saver']))
  assert.ok(playbackMatching('past the current position').includes(locale.Settings['Player Settings'].Buffering['Buffer Ahead']))
  // Scripts without spaces between words match anywhere, even after keywords
  assert.equal(settingsSearchDetailsMatch('深色模式 夜间模式', '间模'), true)
})

test('settings search leaves out settings their switch in the same section hides', () => {
  const index = getters => searchLabels('playback', { getters })
  const defaultVolume = locale.Settings['Player Settings']['Default Volume']
  assert.ok(!index({ getRememberVolume: true }).includes(defaultVolume))
  assert.ok(index({ getRememberVolume: false }).includes(defaultVolume))
  // The switch that shows them stays searchable, even under a shared label.
  const ambientModeStrength = locale.Settings['Player Settings']['Ambient Mode Strength']
  assert.ok(index({ getAmbientMode: false }).includes(locale.Global['Ambient Mode']))
  assert.ok(!index({ getAmbientMode: false }).includes(ambientModeStrength))
  assert.ok(index({ getAmbientMode: true }).includes(ambientModeStrength))
})

test('settings search filters by tags', () => {
  const { 'General Settings': general, 'Player Settings': player } = locale.Settings
  const index = searchIndex(['general', 'playback'], {
    tags: {
      'Settings.General Settings.Exact Publish Dates.Label': ['new'],
      'Settings.General Settings.Auto Load Comments.Label': ['performance'],
      'Settings.Player Settings.Music Visualizer': ['performance', 'new'],
    }
  })
  const sections = [{ type: 'general' }, { type: 'playback' }]
  const search = query => searchSettings(index, sections, query, 'de-DE', { performance: 'Leistung', new: 'Ganz neu' }).map(({ match }) => match.label)
  const dates = general['Exact Publish Dates'].Label
  const comments = general['Auto Load Comments'].Label
  const visualizer = player['Music Visualizer']

  assert.deepEqual(search('#'), [comments, dates, visualizer])
  assert.deepEqual(search('#New'), [dates, visualizer])
  // The start of a tag's English or localized name, without its spaces
  assert.deepEqual(search('#perf'), [comments, visualizer])
  assert.deepEqual(search('#ganzneu'), [dates, visualizer])
  // Text and further tags beside it, in any order, narrow the settings down.
  assert.deepEqual(search('#leistung comments'), [comments])
  assert.deepEqual(search('music #new #perf'), [visualizer])
  assert.deepEqual(search('#unknown'), [])
  assert.deepEqual(splitSettingsSearchLabel('Load comments', '#perf comments', 'en-US'), [
    { text: 'Load ', match: false },
    { text: 'comments', match: true }
  ])
})

test('settings search ranks every matching setting and leaves out text that names none', () => {
  const sections = Object.keys(SETTINGS_SEARCH_SOURCES).map(type => ({ type, title: type, description: '' }))
  const getters = { getBaseTheme: 'dark', getCustomThemes: [], getDisabledPlatforms: [] }
  const index = searchIndex(sections.map(({ type }) => type), {
    store: { getters: new Proxy(getters, { get: (target, key) => target[key] ?? true }) },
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
