import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { load } from 'js-yaml'
import { loadModule } from '../helpers/load-module.mjs'

const messages = load(await readFile(new URL('../../static/locales/en-US.yaml', import.meta.url), 'utf8'))
const shortcuts = { APP: { GENERAL: { NEW_TAB: 'Ctrl+T' } }, VIDEO_PLAYER: { GENERAL: {}, PLAYBACK: {} } }
const loadRegistry = async isLiteBuild => (await loadModule('src/renderer/helpers/commandPaletteRegistry.js', {
  // The Android app saves thumbnails, so its settings list Downloads.
  supportsThumbnailSaving: true,
  getConfiguredKeyboardShortcuts: () => shortcuts,
  DefaultKeyboardShortcuts: shortcuts,
  KeyboardShortcuts: shortcuts,
  shouldShowKeyboardShortcutCommand: () => false,
  isTrendingAvailable: () => false,
  isMostPopularAvailable: () => false,
  isLiteBuild,
  supportsYouTubeAccount: true,
})).createCommandPaletteRegistry
const createRegistry = await loadRegistry(false)

test('opening the ordinary command registry does not read the video library', () => {
  const getters = {
    getChannelsHiddenParsed: [],
    getVideosHiddenParsed: [],
    getForbiddenTitlesParsed: [],
    getTabs: [],
    getTabHistoryState: () => ({}),
    getProfileList: [],
    getAllPlaylists: [],
    getYtDlpDownloads: {},
    getCustomThemes: [],
  }
  Object.defineProperty(getters, 'getHistoryCacheSorted', {
    get: () => { throw new Error('History was scanned before searching') },
  })
  assert.doesNotThrow(() => createRegistry({
    isElectron: false,
    downloads: [],
    isCapacitor: false,
    routePath: '/history',
    routeAvailable: () => true,
    t: key => key,
    tm: path => path.split('.').reduce((value, key) => value?.[key], messages),
    store: { getters },
  }))
})

test('download and tab commands respect Android availability', () => {
  let openedSection
  let openedSearch
  const commands = createRegistry({
    isElectron: false,
    downloads: [{ id: 'finished', status: 'finished' }, { id: 'running', status: 'downloading' }],
    isCapacitor: true,
    routePath: '/history',
    routeAvailable: () => true,
    t: key => key,
    tm: path => path.split('.').reduce((value, key) => value?.[key], messages),
    store: { getters: { getChannelsHiddenParsed: [], getVideosHiddenParsed: [], getForbiddenTitlesParsed: [], getTabs: [], getTabHistoryState: () => ({}), getTabsEnabled: true, getProfileList: [], getAllPlaylists: [], getYtDlpDownloads: {}, getCustomThemes: [] } },
    openSettingsSection: section => { openedSection = section },
    openSettingsSearchResult: (section, match) => { openedSearch = { section, match } },
  })
  assert.ok(!commands.some(command => command.id === 'playback.fullwindow'))
  assert.deepEqual(commands.filter(command => command.id.startsWith('downloads.cancel.')).map(command => command.id), ['downloads.cancel.running'])
  const tabCommands = commands.filter(command => ['tabs.new', 'tabs.close', 'tabs.reload', 'tabs.restore'].includes(command.id))
  assert.equal(tabCommands.length, 4)
  assert.ok(tabCommands.every(command => !command.disabledReason))
  // Hardware keyboards run the same tab shortcuts
  assert.equal(tabCommands.find(command => command.id === 'tabs.new').shortcut, 'Ctrl+T')
  const downloads = commands.find(command => command.id === 'settings.download')
  assert.ok(!downloads.disabledReason)
  const results = commands.filter(command => command.id.startsWith('settings.search.download.'))
  assert.ok(results.length > 0)
  downloads.run()
  assert.equal(openedSection, 'download')
  results[0].run()
  assert.equal(openedSearch.section, 'download')
  assert.ok(openedSearch.match.label)
})

test('lite Android builds omit media download commands and pages that play through yt-dlp', async () => {
  const createLiteRegistry = await loadRegistry(true)
  const commands = createLiteRegistry({
    isElectron: false,
    downloads: [],
    isCapacitor: true,
    routePath: '/history',
    routeAvailable: () => true,
    t: key => key,
    tm: path => path.split('.').reduce((value, key) => value?.[key], messages),
    store: { getters: { getChannelsHiddenParsed: [], getVideosHiddenParsed: [], getForbiddenTitlesParsed: [], getTabs: [], getTabHistoryState: () => ({}), getProfileList: [], getAllPlaylists: [], getYtDlpDownloads: {}, getCustomThemes: [] } },
  })
  assert.ok(commands.some(command => command.id === 'settings.root'))
  assert.ok(!commands.some(command => ['downloads.open', 'navigate.twitch'].includes(command.id)))
  // Thumbnail saving keeps the Downloads settings, like the settings window shows them.
  assert.ok(commands.some(command => command.id === 'settings.download'))
})
