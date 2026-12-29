// @ts-check
// The command palette's commands and search, see useCommandPalette.js. The app
// shows the rows and runs them by their ID.
import { shallowRef, toRaw } from 'vue'
import { useWatchPageLayoutEditor } from '../../renderer/composables/useWatchPageLayout.js'
import { findIndexedVideos } from '../../renderer/helpers/channelIndex'
import { filterCommandPaletteCommands, highlightCommandText } from '../../renderer/helpers/commandPalette'
import { createLibraryVideoIndex, createSubscriptionVideoIndex, hasDownloadSearchChanged, isLocalVideoMutation, searchLocalVideosAsync } from '../../renderer/helpers/commandPaletteVideos'
import { createShownTitleLookup } from '../../renderer/helpers/original-text'
import { getLocalizedShortcut, showToast } from '../../renderer/helpers/utils'
import { supportsYtDlp } from '../../renderer/helpers/ytDlpCapabilities'
import i18n, { tmWithFallback } from '../../renderer/i18n/index'
import store from '../../renderer/store/index'
import { askApp, buildRoute, iconName, openPage } from './app.js'

/** @type {any} */
const t = i18n.global.t
/** Rows of one answer. The app asks for more as its list scrolls. */
const PAGE = 60

/** What the app shows, which decides which commands apply. */
const context = shallowRef(/** @type {any} */ ({}))
/** @type {any} */
let session = null
/** Letters typed before the commands are there wait for the same ones. @type {Promise<void> | null} */
let opening = null

/** @param {any} location */
function navigate(location) {
  return typeof location === 'string' ? openPage({ path: location }) : openPage({ path: location.path, query: location.query })
}

/** @param {number} id @param {any} file */
async function playDownload(id, file) {
  const [{ ytDlp }, { playDownloadedFile, refreshDownloadRecords }] = await Promise.all([
    import('../../renderer/helpers/ytDlp'),
    import('../../renderer/helpers/downloadPlayback'),
  ])
  return playDownloadedFile(id, file, {
    refreshDownloads: (/** @type {number[]} */ ids) => refreshDownloadRecords(ytDlp, store, ids),
    playNative: (/** @type {number} */ downloadId, /** @type {string} */ path) => ytDlp.ytDlpPlayDownload(downloadId, path),
    navigate,
    fileNotFound: () => showToast({ message: t('Downloads.File Not Found'), icon: ['fas', 'circle-exclamation'] }),
  })
}

function videoSources() {
  const { getters } = store
  return {
    history: toRaw(getters.getHistoryCacheSorted),
    saveVideoHistoryWithLastViewedPlaylist: getters.getSaveVideoHistoryWithLastViewedPlaylist,
    playlists: toRaw(getters.getAllPlaylists),
    downloads: toRaw(getters.getYtDlpDownloads),
    queue: toRaw(getters.getWatchQueue),
    group: t('CommandPalette.Groups.Local Videos'),
    subscriptionGroup: t('Subscriptions.Subscriptions'),
    sources: {
      history: t('History.History'),
      playlists: t('Playlists'),
      downloads: t('Settings.Download Settings.Download Settings'),
      queue: t('Video.Queue'),
      unlisted: t('Video.Unlisted'),
    },
    createShownTitleLookup,
    playLibraryVideo: (/** @type {any} */ _video, /** @type {any} */ location) => navigate(location),
    playDownloadedVideo: playDownload,
    playQueuedVideo: async (/** @type {any} */ location) => {
      // Without a page to load, the video that already plays starts over.
      if (withoutTimestamp(buildRoute(location.path, location.query)) === withoutTimestamp(context.value.route ?? '')) {
        await askApp('player.restart')
      } else await navigate(location)
    },
    removeQueuedVideo: (/** @type {string} */ id) => {
      const video = getters.getWatchQueue.find((/** @type {any} */ item) => item.queueItemId === id)
      store.commit('removeVideoFromWatchQueue', id)
      if (video) store.commit('setPlayedQueueVideo', video)
    },
  }
}

/** @param {string} route */
function withoutTimestamp(route) {
  const url = new URL(route, 'https://opentubex.invalid')
  url.searchParams.delete('timestamp')
  return `${url.pathname}${url.search}${url.hash}`
}

async function open() {
  const { createCommandPaletteRegistry } = await import('../../renderer/helpers/commandPaletteRegistry')
  // Closed meanwhile
  if (opening === null) return
  const { route = '/', phoneLayout = true, tabletLayout = false, hardwareKeyboardAttached = false } = context.value
  const locale = i18n.global.locale.value
  const commands = /** @type {any} */ (createCommandPaletteRegistry)({
    t,
    tm: tmWithFallback,
    locale,
    routePath: route.split(/[?#]/)[0],
    store,
    downloads: Object.values(store.getters.getYtDlpDownloads),
    isElectron: false,
    isCapacitor: true,
    phoneLayout,
    capacitorTabletLayout: tabletLayout,
    watchPageLayoutEditor: useWatchPageLayoutEditor().available.value,
    hardwareKeyboardAttached,
    navigate,
    openSettingsSection: (/** @type {string} */ section) => askApp('settings.open', { section }),
    openSettingsSearchResult: (/** @type {string} */ section, /** @type {any} */ match) => askApp('settings.open', {
      section, match: { ...match, icon: iconName(match.icon) },
    }),
    openSettingsView: (/** @type {string | null} */ view) => askApp('settings.open', { view }),
    goHistory: (/** @type {number} */ offset) => askApp('tabs.go', { offset }),
    openFindbar: () => askApp('find.open'),
    focusSearch: () => askApp('search.focus'),
    showKeyboardShortcuts: () => store.dispatch('showKeyboardShortcutPrompt'),
    createTab: () => store.dispatch('createTab', { makeActive: true }),
    closeTabs: () => askApp('tabs.closeActive'),
    reloadTabs: () => askApp('tabs.reload', {}),
    runShortcut: (/** @type {string} */ shortcut) => askApp('player.shortcut', { shortcut }),
    createWindow: () => {},
    routeAvailable: (/** @type {string} */ path) => path !== '/twitch' || supportsYtDlp,
    supportsLocalApi: !!process.env.SUPPORTS_LOCAL_API,
    isMac: false,
    isLinuxWayland: false,
    supportsAutoPictureInPictureMinimize: false,
  })
  /** @type {any} */
  const next = {
    locale,
    commands,
    library: null,
    saved: null,
    rows: [],
    query: '',
  }
  const downloads = new Map(Object.entries(store.getters.getYtDlpDownloads))
  next.unsubscribe = store.subscribe(({ type, payload }) => {
    if (type === 'upsertYtDlpDownload') {
      const changed = hasDownloadSearchChanged(downloads.get(payload.id), payload)
      downloads.set(payload.id, payload)
      if (!changed) return
    } else if (type === 'removeYtDlpDownload') downloads.delete(payload)
    if (isLocalVideoMutation(type)) next.library = null
  })
  session?.unsubscribe()
  session = next
}

/** @param {any} command */
function toRow(command) {
  return {
    id: command.id,
    label: highlightCommandText(command.label, session.query, session.locale),
    group: command.group,
    detail: command.disabledReason || command.detail || '',
    icon: iconName(command.icon),
    image: command.iconUrl || null,
    profile: command.profile?._id ?? null,
    shortcut: context.value.hardwareKeyboardAttached && command.shortcut ? getLocalizedShortcut(command.shortcut) : '',
    isEnabled: !command.disabledReason,
  }
}

/** Rows of one group follow each other, in the order their groups first appear. */
function grouped(/** @type {any[]} */ commands) {
  /** @type {Map<string, any[]>} */
  const groups = new Map()
  for (const command of commands) {
    const group = groups.get(command.group)
    if (group) group.push(command)
    else groups.set(command.group, [command])
  }
  return [...groups.values()].flat()
}

export const paletteApi = {
  /** @param {{ route: string, phoneLayout: boolean, tabletLayout: boolean, hardwareKeyboardAttached: boolean }} input */
  'shell.openPalette': async input => {
    context.value = input
    opening = open()
    await opening
  },
  'shell.closePalette': () => {
    opening = null
    session?.unsubscribe()
    session = null
  },
  /**
   * @param {{ query: string, videos?: boolean }} input without `videos`, only commands, which answer at once
   */
  'shell.searchPalette': async ({ query, videos = false }, /** @type {{ signal: AbortSignal }} */ { signal }) => {
    if (!session) await (opening ??= open())
    // Closed meanwhile
    if (!session) return null
    // The palette can close and open again during a search.
    const current = session
    const { commands, locale } = current
    /** @type {any[]} */
    let matches = commands
    if (videos && query.trim() !== '') {
      const saved = current.saved ?? createSubscriptionVideoIndex(videoSources(), await findIndexedVideos(
        store.getters.getActiveProfile.subscriptions.map((/** @type {any} */ channel) => channel.id)
      ))
      if (session !== current) return null
      current.saved = saved
      // A video that plays saves its position every few seconds, which drops this one from the session.
      const library = current.library ??= createLibraryVideoIndex(videoSources())
      const found = await searchLocalVideosAsync([library, saved], query, locale, () => signal.aborted)
      if (found === null || session !== current) return null
      matches = [...commands, ...found]
    }
    const filtered = filterCommandPaletteCommands(matches, query, locale)
    current.query = query
    current.rows = grouped(query.trim() === ''
      ? filtered.filter((/** @type {any} */ command) => !command.searchOnly && (!command.contextual || !command.disabledReason))
      : filtered)
    return {
      total: current.rows.length,
      label: t('CommandPalette.Result Count', { count: current.rows.length }, current.rows.length),
      rows: current.rows.slice(0, PAGE).map(toRow),
    }
  },
  /** @param {{ start: number }} input */
  'shell.paletteRows': ({ start }) => session?.rows.slice(start, start + PAGE).map(toRow) ?? [],
  /** @param {{ id: string }} input */
  'shell.runPalette': async ({ id }) => {
    const command = session?.rows.find((/** @type {any} */ row) => row.id === id)
    if (!command || command.disabledReason) return
    await command.run()
  },
}
