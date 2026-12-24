import { computed, nextTick, ref, shallowRef } from 'vue'

import { tmWithFallback } from '../i18n/index'
import { keyboardEventInitFromShortcut } from '../helpers/commandPalette'
import { isExternalMediaHistoryId } from '../helpers/externalMediaHistory'
import { openExternalMediaInExternalPlayer } from '../helpers/externalMediaPlayer'
import { canMarkHistoryEntryAsWatched } from '../helpers/history'
import { createShownTitleLookup } from '../helpers/original-text'
import { isLinuxWayland, supportsAutoPictureInPictureMinimize } from '../helpers/platform'
import { openInExternalPlayer, openInternalPath, showToast } from '../helpers/utils'
import { tabMediaCoordinator } from '../tabs/TabMediaCoordinator'

/**
 * The command palette's state, its commands and video sources, and the
 * actions they run.
 * @param {object} options
 * @param {import('vuex').Store} options.store
 * @param {(key: string, values?: object) => string} options.t
 * @param {import('vue').Ref<string>} options.locale
 * @param {import('vue-router').RouteLocationNormalizedLoaded} options.route
 * @param {import('vue-router').Router} options.router
 * @param {{ push: Function, go: Function } | null} options.navigation
 * @param {import('vue').Ref<string | null>} options.presentedTabId
 * @param {import('vue').Ref<string>} options.landingPage
 * @param {import('vue').Ref<boolean>} options.showTutorial
 * @param {import('vue').Ref<boolean>} options.isAnyPromptOpen
 * @param {import('vue').Ref<boolean>} options.phoneLayout
 * @param {import('vue').Ref<boolean>} options.capacitorTabletLayout
 * @param {import('vue').Ref<boolean>} options.hardwareKeyboardAttached
 * @param {(section: string) => void} options.openSettingsSection
 * @param {(section: string, match: object) => void} options.openSettingsSearchResult
 * @param {(view: string) => void} options.openSettingsView
 * @param {() => void} options.openFindbar
 * @param {() => Promise<boolean>} options.closeShortcutTabs
 * @param {() => string[]} options.getShortcutTabIds
 * @param {(tabId: string) => Promise<void>} options.prepareAndReloadTab
 */
export function useCommandPalette({
  store,
  t,
  locale,
  route,
  router,
  navigation,
  presentedTabId,
  landingPage,
  showTutorial,
  isAnyPromptOpen,
  phoneLayout,
  capacitorTabletLayout,
  hardwareKeyboardAttached,
  openSettingsSection,
  openSettingsSearchResult,
  openSettingsView,
  openFindbar,
  closeShortcutTabs,
  getShortcutTabIds,
  prepareAndReloadTab,
}) {
  const isElectron = process.env.IS_ELECTRON
  const isCapacitor = process.env.IS_CAPACITOR
  const usesLogicalTabs = isElectron || isCapacitor
  const availableRoutePaths = new Set(router.getRoutes().map(candidate => candidate.path))
  const commandPaletteOpen = ref(false)
  const createCommandPaletteRegistryRef = shallowRef(null)
  const commandPaletteDownloads = computed(previous => {
    const downloads = Object.values(store.getters.getYtDlpDownloads).map(({ id, title, status }) => ({ id, title, status }))
    return previous?.length === downloads.length && downloads.every((download, index) => (
      download.id === previous[index].id && download.title === previous[index].title && download.status === previous[index].status
    ))
      ? previous
      : downloads
  })
  const commandPaletteVideoSources = computed(() => ({
    history: store.getters.getHistoryCacheSorted,
    saveVideoHistoryWithLastViewedPlaylist: store.getters.getSaveVideoHistoryWithLastViewedPlaylist,
    playlists: store.getters.getAllPlaylists,
    downloads: store.getters.getYtDlpDownloads,
    queue: store.getters.getWatchQueue,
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
    playLibraryVideo: playLibraryVideoFromCommandPalette,
    playDownloadedVideo: playDownloadedVideoFromCommandPalette,
    playQueuedVideo: playQueuedVideoFromCommandPalette,
    removeQueuedVideo: id => {
      const videoId = store.getters.getWatchQueue.find(item => item.queueItemId === id)?.videoId
      store.commit('removeVideoFromWatchQueue', id)
      // The command palette removes a queued video to play it
      if (videoId) store.commit('setPlayedQueueVideoId', videoId)
    },
  }))
  const commandPaletteCommands = computed(() => {
    if (!commandPaletteOpen.value || createCommandPaletteRegistryRef.value === null) return []
    return createCommandPaletteRegistryRef.value({
      t,
      tm: tmWithFallback,
      locale: locale.value,
      routePath: route.path,
      store,
      downloads: commandPaletteDownloads.value,
      isElectron,
      isCapacitor,
      phoneLayout: phoneLayout.value,
      capacitorTabletLayout: capacitorTabletLayout.value,
      hardwareKeyboardAttached: hardwareKeyboardAttached.value,
      navigate: navigateFromCommandPalette,
      openSettingsSection,
      openSettingsSearchResult,
      openSettingsView,
      goHistory: goHistoryFromCommandPalette,
      openFindbar,
      focusSearch: focusSearchFromCommandPalette,
      showKeyboardShortcuts: () => store.dispatch('showKeyboardShortcutPrompt'),
      createTab: () => store.dispatch('createTab', { makeActive: true }),
      closeTabs: closeTabsFromCommandPalette,
      reloadTabs: reloadTabsFromCommandPalette,
      runShortcut: runShortcutFromCommandPalette,
      createWindow: createWindowFromCommandPalette,
      routeAvailable: path => availableRoutePaths.has(path),
      supportsLocalApi: !!process.env.SUPPORTS_LOCAL_API,
      isMac: process.platform === 'darwin',
      isLinuxWayland: isLinuxWayland.value,
      supportsAutoPictureInPictureMinimize: supportsAutoPictureInPictureMinimize.value,
    })
  })

  function openCommandPalette() {
    if (showTutorial.value || (!commandPaletteOpen.value && isAnyPromptOpen.value)) return
    if (createCommandPaletteRegistryRef.value === null) {
      import('../helpers/commandPaletteRegistry')
        .then(({ createCommandPaletteRegistry }) => {
          createCommandPaletteRegistryRef.value = createCommandPaletteRegistry
        })
        .catch(error => console.error('Failed to load command palette registry', error))
    }
    commandPaletteOpen.value = true
  }

  function closeCommandPalette() {
    commandPaletteOpen.value = false
  }

  function navigateFromCommandPalette(location) {
    if (isElectron) {
      return navigation.push(presentedTabId.value, location)
    }
    return router.push(location)
  }

  async function playLibraryVideoFromCommandPalette(video, location) {
    if (!isElectron || store.getters.getExternalPlayer === '' || store.getters.getDefaultViewingMode !== 'external_player') {
      return navigateFromCommandPalette(location)
    }
    // The viewer can switch tabs while the player launches
    const incognito = store.getters.getTabIncognito(presentedTabId.value)
    tabMediaCoordinator.dispatchAction('pause', {}, presentedTabId.value)
    if (isExternalMediaHistoryId(video.videoId)) {
      await openExternalMediaInExternalPlayer(video, incognito)
      return
    }
    await store.dispatch('ensureHistoryEntries', [video.videoId])
    const history = store.getters.getHistoryCacheById[video.videoId]
    const saveProgress = ['auto', 'semi-auto'].includes(store.getters.getWatchedProgressSavingMode)
    const opened = await openInExternalPlayer({
      videoId: video.videoId,
      // Palette results have no position within a remote playlist.
      playlistId: null,
      startTime: saveProgress ? history?.watchProgress ?? 0 : 0,
      playbackRate: store.getters.getDefaultPlayback,
    })
    if (opened && store.getters.getRememberHistory && !incognito &&
      canMarkHistoryEntryAsWatched(video)) {
      store.dispatch('updateHistory', {
        ...video,
        ...history,
        watchProgress: history?.watchProgress ?? 0,
        isWatched: true,
        timeWatched: history?.timeWatched ?? Date.now(),
        type: 'video',
      })
    }
  }

  function playQueuedVideoFromCommandPalette(location) {
    const currentRoute = usesLogicalTabs ? store.getters.getTabById(presentedTabId.value)?.route : route
    const withoutTimestamp = fullPath => {
      const url = new URL(fullPath, 'https://opentubex.invalid')
      url.searchParams.delete('timestamp')
      return `${url.pathname}${url.search}${url.hash}`
    }
    if (currentRoute && withoutTimestamp(router.resolve(location).fullPath) === withoutTimestamp(currentRoute.fullPath)) {
      // No Watch page loads to take the marker, and the current video was already checked.
      store.commit('setPlayedQueueVideoId', null)
      const mediaTabId = usesLogicalTabs ? presentedTabId.value : 'web'
      tabMediaCoordinator.dispatchAction('seekto', { seekTime: 0 }, mediaTabId)
      tabMediaCoordinator.dispatchAction('play', {}, mediaTabId)
      return
    }
    return navigateFromCommandPalette(location)
  }

  async function playDownloadedVideoFromCommandPalette(id, file) {
    const [{ ytDlp }, { playDownloadedFile, refreshDownloadRecords }] = await Promise.all([
      import('../helpers/ytDlp'),
      import('../helpers/downloadPlayback')
    ])
    return playDownloadedFile(id, file, {
      refreshDownloads: ids => refreshDownloadRecords(ytDlp, store, ids),
      playNative: (id, path) => ytDlp.ytDlpPlayDownload(id, path),
      navigate: navigateFromCommandPalette,
      fileNotFound: () => showToast({ message: t('Downloads.File Not Found'), icon: ['fas', 'circle-exclamation'] }),
    })
  }

  function goHistoryFromCommandPalette(offset) {
    if (usesLogicalTabs) {
      return navigation.go(presentedTabId.value, offset)
    }
    return router.go(offset)
  }

  function focusSearchFromCommandPalette() {
    window.dispatchEvent(new CustomEvent('opentubex:focus-search'))
  }

  function createWindowFromCommandPalette() {
    if (isElectron) {
      openInternalPath({
        path: landingPage.value,
        doCreateNewWindow: true
      })
      return
    }

    const url = new URL(window.location.href)
    url.hash = landingPage.value
    window.open(url.toString(), '_blank', 'noreferrer')
  }

  async function closeTabsFromCommandPalette() {
    const hasRemainingTabs = await closeShortcutTabs()
    if (!hasRemainingTabs) window.close()
  }

  function reloadTabsFromCommandPalette() {
    for (const tabId of getShortcutTabIds()) prepareAndReloadTab(tabId)
  }

  function runShortcutFromCommandPalette(shortcut) {
    nextTick(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', keyboardEventInitFromShortcut(shortcut)))
    })
  }

  return {
    commandPaletteOpen,
    commandPaletteCommands,
    commandPaletteVideoSources,
    openCommandPalette,
    closeCommandPalette,
    goHistoryFromCommandPalette,
  }
}
