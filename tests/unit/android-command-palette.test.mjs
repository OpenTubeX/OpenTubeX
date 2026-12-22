import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { load } from 'js-yaml'
import { getSettingsCategories } from '../../src/renderer/helpers/settingsCategories.js'
import { createSettingsSearchIndex } from '../../src/renderer/helpers/settingsSearch.js'
import { isPlayerRoutePath } from '../../src/renderer/tabs/playerDockDestination.js'

const messages = load(await readFile(new URL('../../static/locales/en-US.yaml', import.meta.url), 'utf8'))
const source = (await readFile(new URL('../../src/renderer/helpers/commandPaletteRegistry.js', import.meta.url), 'utf8'))
  .replace(/^import[\s\S]*? from ['"][^'"]+['"]\n/gm, '')
  .replace('export function', 'function')
const shortcuts = { APP: { GENERAL: { NEW_TAB: 'Ctrl+T' } }, VIDEO_PLAYER: { GENERAL: {}, PLAYBACK: {} } }
const loadRegistry = isLiteBuild => new Function('createSettingsSearchIndex', 'getSettingsCategories', 'supportsThumbnailSaving', 'getConfiguredKeyboardShortcuts',
  'DefaultKeyboardShortcuts', 'KeyboardShortcuts', 'shouldShowKeyboardShortcutCommand',
  'isTrendingAvailable', 'isMostPopularAvailable', 'isLiteBuild', 'isPlayerRoutePath', 'supportsYouTubeAccount', `${source}\nreturn createCommandPaletteRegistry`)(
  // The Android app saves thumbnails, so its settings list Downloads.
  createSettingsSearchIndex, getSettingsCategories, true, () => shortcuts, shortcuts, shortcuts, () => false, () => false, () => false, isLiteBuild, isPlayerRoutePath, true
)
const createRegistry = loadRegistry(false)

test('opening the ordinary command registry does not read the video library', () => {
  const getters = {
    getChannelsHiddenParsed: [],
    getVideosHiddenParsed: [],
    getForbiddenTitlesParsed: [],
    getTabs: [],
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
    store: { getters: { getChannelsHiddenParsed: [], getVideosHiddenParsed: [], getForbiddenTitlesParsed: [], getTabs: [], getTabsEnabled: true, getProfileList: [], getAllPlaylists: [], getYtDlpDownloads: {}, getCustomThemes: [] } },
    openSettingsSection: section => { openedSection = section },
    openSettingsSearchResult: (section, match) => { openedSearch = { section, match } },
  })
  assert.ok(!commands.some(command => command.id === 'playback.fullwindow'))
  assert.deepEqual(commands.filter(command => command.id.startsWith('downloads.cancel.')).map(command => command.id), ['downloads.cancel.running'])
  const tabCommands = commands.filter(command => ['tabs.new', 'tabs.close', 'tabs.reload', 'tabs.restore'].includes(command.id))
  assert.equal(tabCommands.length, 4)
  assert.ok(tabCommands.every(command => command.disabledReason === ''))
  // Hardware keyboards run the same tab shortcuts
  assert.equal(tabCommands.find(command => command.id === 'tabs.new').shortcut, 'Ctrl+T')
  const downloads = commands.find(command => command.id === 'settings.download')
  assert.equal(downloads.disabledReason, '')
  const results = commands.filter(command => command.id.startsWith('settings.search.download.'))
  assert.ok(results.length > 0)
  downloads.run()
  assert.equal(openedSection, 'download')
  results[0].run()
  assert.equal(openedSearch.section, 'download')
  assert.ok(openedSearch.match.label)
})

test('lite Android builds omit media download commands and pages that play through yt-dlp', () => {
  const createLiteRegistry = loadRegistry(true)
  const commands = createLiteRegistry({
    isElectron: false,
    downloads: [],
    isCapacitor: true,
    routePath: '/history',
    routeAvailable: () => true,
    t: key => key,
    tm: path => path.split('.').reduce((value, key) => value?.[key], messages),
    store: { getters: { getChannelsHiddenParsed: [], getVideosHiddenParsed: [], getForbiddenTitlesParsed: [], getTabs: [], getProfileList: [], getAllPlaylists: [], getYtDlpDownloads: {}, getCustomThemes: [] } },
  })
  assert.ok(commands.some(command => command.id === 'settings.root'))
  assert.ok(!commands.some(command => ['downloads.open', 'navigate.twitch'].includes(command.id)))
  // Thumbnail saving keeps the Downloads settings, like the settings window shows them.
  assert.ok(commands.some(command => command.id === 'settings.download'))
})
