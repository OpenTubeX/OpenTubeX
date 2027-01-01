// @ts-check
// A playlist's page: one of the user's with its editing, or one of YouTube's.
import { computed, ref, shallowRef, toRaw, watch } from 'vue'
import store from '../../renderer/store/index'
import { PLAYLIST_PRELOAD_CONFIRM_THRESHOLD } from '../../constants'
import { usePlaylistItemEditing } from '../../renderer/composables/usePlaylistItemEditing'
import { isExternalMediaHistoryId } from '../../renderer/helpers/externalMediaHistory'
import { filterBySearchAsync, readSearchFields, VIDEO_SEARCH_FIELDS } from '../../renderer/helpers/localSearch'
import { createPlaylistBookmark } from '../../renderer/helpers/playlist-bookmarks'
import {
  fillMissingPlaylistVideoDurations,
  getPlaylistSortOrder,
  getRemotePlaylistSortOrderValues,
  getSortedPlaylistItems,
  getSortedRemotePlaylistItems,
  isDurationSortOrder,
  isEndlessMix,
  isSortedByYouTube,
  SORT_BY_VALUES,
} from '../../renderer/helpers/playlists'
import { addingMissingVideos, addMissingPlaylistVideos, addNewSourceVideosToPlaylist, loadPlaylistVideos, scanPlaylistForUnavailableVideos, unavailableVideoScans } from '../../renderer/helpers/playlistTasks'
import { getQuickBookmarkIconValue } from '../../renderer/helpers/quickBookmarkIcons'
import { isVideoHiddenByPreferences } from '../../renderer/helpers/subscriptionFilters'
import { downloadMenuItem } from '../../renderer/helpers/templateDownloads'
import { getIconForSortPreference } from '../../renderer/helpers/utils'
import { isRejectedByYouTube, refreshYouTubePlaylist, sendsPlaylistChangesToYouTube, YOUTUBE_REJECTED_PLAYLIST_CHARACTERS } from '../../renderer/helpers/youtube-sync'
import { supportsYtDlp } from '../../renderer/helpers/ytDlpCapabilities'
import { formatDate } from '../../renderer/helpers/dateFormat'
import i18n from '../../renderer/i18n/index'
import { copyToClipboard, ERROR_TOAST_ICON, showToast } from '../actions/toasts.js'
import { ask, openSheet } from '../actions/effects.js'
import { shownEntry } from '../actions/menus.js'
import {
  countDuplicates,
  countWatched,
  exportPlaylist,
  playlistFailed,
  playlistNameError,
  queuePlaylist,
  removeSavedPlaylist,
  savedThumbnail,
  setPlaylistPinned,
  setQuickBookmarkTarget,
} from '../actions/playlists.js'
import { iconName } from '../format/icons.js'
import { linkedText } from '../format/richText.js'
import { durationTexts, secondsAtSpeed } from '../format/duration.js'
import { formatNumber, locale, t, videosText, viewsText } from '../format/text.js'
import { createList, listInfo } from '../lists.js'
import { createPlaylistLoader } from './playlistLoader.js'
import { createPlaylistPreload } from './playlistPreload.js'
import { createSearch } from './search.js'

/** @typedef {import('../format/context.js').ItemContext} ItemContext */

const SORT_ORDERS = Object.values(SORT_BY_VALUES)

/** @param {string} order @param {boolean} own */
function playlistSortLabel(order, own) {
  switch (order) {
    case SORT_BY_VALUES.Custom: return own ? t('Playlist.Sort By.Custom') : t('Playlist.Sort By.Default')
    case SORT_BY_VALUES.DateAddedNewest: return t('Playlist.Sort By.DateAddedNewest')
    case SORT_BY_VALUES.DateAddedOldest: return t('Playlist.Sort By.DateAddedOldest')
    case SORT_BY_VALUES.PublishedNewest: return t('Playlist.Sort By.PublishedNewest')
    case SORT_BY_VALUES.PublishedOldest: return t('Playlist.Sort By.PublishedOldest')
    case SORT_BY_VALUES.VideoTitleAscending: return t('Playlist.Sort By.VideoTitleAscending')
    case SORT_BY_VALUES.VideoTitleDescending: return t('Playlist.Sort By.VideoTitleDescending')
    case SORT_BY_VALUES.AuthorAscending: return t('Playlist.Sort By.AuthorAscending')
    case SORT_BY_VALUES.AuthorDescending: return t('Playlist.Sort By.AuthorDescending')
    case SORT_BY_VALUES.VideoDurationAscending: return t('Playlist.Sort By.VideoDurationAscending')
    default: return t('Playlist.Sort By.VideoDurationDescending')
  }
}

/** @param {number} time */
function updatedText(time) {
  return formatDate(time, locale(), store.getters.getDateFormat, { year: 'numeric', month: 'short', day: 'numeric' })
}

/** @param {any[]} videos */
function withLengths(videos) {
  store.getters.getHistoryEntriesRevision // eslint-disable-line no-unused-expressions
  return fillMissingPlaylistVideoDurations(videos, toRaw(store.getters.getHistoryCacheById))
}

/**
 * @param {{ id: string, own?: boolean, show?: boolean, season?: string, query?: string, thumbnail?: string, incognito?: boolean, tab?: string }} input
 * @param {{ id: string, shown: import('vue').Ref<boolean> }} page
 */
export function createPlaylistPage(input, page) {
  const { id, own = false, incognito = false } = input
  const season = ref(input.season ?? '')
  const show = ref(input.show === true)
  const query = ref(input.query ?? '')
  const remoteSortOrder = ref(/** @type {string} */ (SORT_BY_VALUES.Custom))
  const noticeClosed = ref(false)
  const queueing = ref(false)
  const saving = ref(false)
  /** @type {(() => void) | null} */
  let cancelQueueing = null
  let lengthNoticeShown = false

  const playlist = computed(() => own ? store.getters.getPlaylist(id) : null)
  const remote = own ? null : createPlaylistLoader({ id, show: () => show.value, season: () => season.value, incognito, onSeason: () => list.restart() })
  /** Always replaced, never changed in place. The user's own playlists show moves before they are saved. */
  const ownVideos = shallowRef(/** @type {any[]} */ ([]))
  const videos = remote ? remote.videos : ownVideos

  const editing = usePlaylistItemEditing({
    playlistId: () => id,
    items: ownVideos,
    shownItems: () => shownVideos.value,
    reload: readOwnVideos,
    isLoading: () => !store.getters.getPlaylistsReady,
  })
  function readOwnVideos() {
    // Raw, as sorting thousands of videos through reactive proxies is many times slower.
    ownVideos.value = playlist.value ? editing.withPendingOrder(id, toRaw(playlist.value.videos)).slice() : []
  }
  if (own) {
    // The version counts repairs, which edit the saved videos in place.
    watch(() => [playlist.value, playlist.value?.lastUpdatedAt, playlist.value?.videos, playlist.value?.videos.length, store.getters.getPlaylistMetadataVersion],
      readOwnVideos, { immediate: true, flush: 'sync' })
    // Opening a synced playlist brings in changes on YouTube, also moved videos, which the sync does not see.
    watch(() => store.getters.getPlaylistsReady && playlist.value?.youTube != null, synced => {
      if (synced) refreshYouTubePlaylist(id)
    }, { immediate: true })
    // Opening a copied one can add new videos of its source.
    watch(() => store.getters.getPlaylistsReady, ready => {
      if (ready) addNewSourceVideosToPlaylist(id, { ifOlderThan: 60_000 })
    }, { immediate: true })
    if (!store.getters.getPlaylistsReady) store.dispatch('ensurePlaylistsLoaded').catch((/** @type {unknown} */ error) => console.error(error))
  } else {
    remote?.load()
  }

  /** Without the videos whose removal can still be undone. */
  const shownVideos = computed(() => {
    const removed = new Set(editing.toBeDeletedPlaylistItemIds.value)
    return removed.size === 0 ? videos.value : videos.value.filter(video => !removed.has(video.playlistItemId))
  })
  const hasDates = computed(() => shownVideos.value.some(video => typeof video.published === 'number' && !Number.isNaN(video.published) && video.published !== 0))
  const sortOrders = computed(() => own ? SORT_ORDERS : getRemotePlaylistSortOrderValues(hasDates.value, id))
  const sortOrder = computed(() => own
    ? getPlaylistSortOrder(playlist.value, store.getters.getUserPlaylistSortOrder)
    : sortOrders.value.includes(remoteSortOrder.value) ? remoteSortOrder.value : SORT_BY_VALUES.Custom)
  const hasMore = computed(() => remote?.hasMore.value ?? false)
  const canLoadMore = () => hasMore.value && remote?.status.moreError === null
  // A mix has no last page, so sorting, searching, preloading, and selecting
  // downloads cover only its loaded videos instead of loading the rest first.
  const isMix = !own && isEndlessMix(id)
  const canLoadRest = () => !isMix && canLoadMore()
  /** Whether the download prompt waits for the rest of the videos. */
  const loadsAll = ref(false)
  const waitsForSort = computed(() => !own && sortOrder.value !== SORT_BY_VALUES.Custom && canLoadRest())

  function sortVideos() {
    const order = sortOrder.value
    if (isSortedByYouTube(playlist.value, order)) return videos.value
    let list = videos.value
    if (isDurationSortOrder(order)) {
      const filled = withLengths(list)
      list = filled.items
      if (filled.anyVideoMissingDuration && !lengthNoticeShown) {
        lengthNoticeShown = true
        showToast({ message: t('User Playlists.SinglePlaylistView.Toast.This playlist has a video with a duration error'), time: 5000, icon: ERROR_TOAST_ICON })
      }
    }
    return own ? getSortedPlaylistItems(list, order, locale()) : getSortedRemotePlaylistItems(id, list, order, locale())
  }
  /** Kept while a sort order waits for the remaining pages, so the list sorts once instead of after each page. */
  let lastSorted = /** @type {any[]} */ ([])
  const sortedVideos = computed(() => {
    if (waitsForSort.value) return lastSorted
    const removed = new Set(editing.toBeDeletedPlaylistItemIds.value)
    const sorted = sortVideos()
    lastSorted = removed.size === 0 ? sorted : sorted.filter(video => !removed.has(video.playlistItemId))
    return lastSorted
  })
  // The user's playlists keep members-only videos, YouTube's follow the channel settings.
  const availableVideos = computed(() => own
    ? sortedVideos.value
    : sortedVideos.value.filter(video => !isVideoHiddenByPreferences(video, { membersOnlyChannelIds: store.getters.getMembersOnlyChannelIdSet })))
  const search = createSearch({
    items: () => availableVideos.value,
    query: () => query.value.trim(),
    fields: items => readSearchFields(items, VIDEO_SEARCH_FIELDS),
    options: locale,
    filter: (items, text, isCancelled) => filterBySearchAsync(items, text, VIDEO_SEARCH_FIELDS, { locale: locale() }, isCancelled),
  })
  const positions = computed(() => new Map((own ? shownVideos.value : availableVideos.value).map((video, index) => [video.playlistItemId ?? video, index])))
  // Searching and sorting only see loaded videos, so they load the remaining pages while the page shows.
  watch(() => page.shown.value && (waitsForSort.value || (!own && query.value.trim() !== '' && canLoadRest())) && !remote?.status.loadingMore && !remote?.status.loading, load => {
    if (load) remote?.loadMore()
  })

  const canReorder = computed(() => own && query.value.trim() === '' && sortOrder.value === SORT_BY_VALUES.Custom &&
    !editing.pendingDeletionRemovalInProgress.value && playlist.value?.youTube?.playlistId !== 'LL' && shownVideos.value.length >= 2)

  /** @type {ItemContext} */
  const baseContext = {
    page: 'playlist',
    incognito,
    numbered: true,
    // Like the other apps, the page lists everything the playlist has.
    channelsHidden: false,
    forbiddenTitles: false,
    membersOnly: false,
    hideUpcomingPremieres: false,
  }
  const list = createList(`${page.id}/videos`, {
    items: () => search.results.value,
    filter: false,
    context: () => ({
      ...baseContext,
      playlist: {
        id,
        type: own ? 'user' : '',
        sortOrder: own ? undefined : sortOrder.value,
        canReorder: canReorder.value,
        canRemove: own,
        move: moveVideo,
        remove: video => editing.removeVideoWithUndo(video.videoId, video.playlistItemId),
      },
      numbered: false,
      overridesFor: video => {
        const position = positions.value.get(video.playlistItemId ?? video)
        return position === undefined ? null : { listPosition: position + 1 }
      },
    }),
    key: video => video.playlistItemId ?? (video.index != null ? `${video.videoId}@${video.index}` : video.videoId),
    // Another page would keep reordering a sorted mix, and a search without results would keep asking for more.
    hasMore: () => hasMore.value && !(isMix && (query.value.trim() !== '' || sortOrder.value !== SORT_BY_VALUES.Custom)),
    async more() {
      await remote?.loadMore()
      if (remote?.status.moreError) throw new Error(remote.status.moreError)
    },
  })

  /** @param {any} video @param {'up' | 'down' | 'top' | 'bottom'} to */
  function moveVideo({ videoId, playlistItemId }, to) {
    if (to === 'up') editing.moveVideoUp(videoId, playlistItemId)
    else if (to === 'down') editing.moveVideoDown(videoId, playlistItemId)
    else if (to === 'top') editing.moveVideoToTheTop(videoId, playlistItemId)
    else editing.moveVideoToTheBottom(videoId, playlistItemId)
  }

  const preload = createPlaylistPreload({
    videoIds: () => [...new Set(videos.value.map(video => video.videoId).filter(videoId => typeof videoId === 'string' && videoId !== '' && !isExternalMediaHistoryId(videoId)))],
    isComplete: () => (isMix || !hasMore.value) && !(remote?.status.loading),
    async loadAll() {
      while (canLoadRest()) await remote?.loadMore()
      return isMix || !hasMore.value
    },
    incognito,
  })

  const title = () => own ? playlist.value?.playlistName ?? '' : remote?.info.title ?? ''
  const channelName = () => remote?.info.channelName ?? ''
  // YouTube doesn't say how many videos a mix has, so the loaded ones count.
  const videoCount = () => remote && Number.isFinite(remote.info.videoCount) ? remote.info.videoCount : shownVideos.value.length
  const isSaved = () => !own && store.getters.getPlaylistBookmark(id) != null

  function error() {
    if (!own) return remote?.status.error ?? null
    if (playlist.value || !store.getters.getPlaylistsReady) return null
    return { message: t('User Playlists.SinglePlaylistView.Toast.This playlist does not exist'), retryable: false }
  }

  function thumbnail() {
    const { getters } = store
    if (getters.getThumbnailPreference === 'hidden') return null
    if (own) return playlist.value?.customThumbnail || (shownVideos.value[0] ? savedThumbnail(shownVideos.value[0]) : null)
    return (getters.getBackendPreference !== 'invidious' && remote?.info.thumbnail) ||
      (remote?.info.firstVideoId ? savedThumbnail({ videoId: remote.info.firstVideoId }) : null)
  }

  /** Its lines, whose total turns into the `regular` one like the length on a card. @returns {{ text: string, regular?: string }[]} */
  function statistics() {
    if (store.getters.getHidePlaylistStats || (own && !playlist.value)) return []
    const updated = own
      ? playlist.value.lastUpdatedAt > 0 ? updatedText(playlist.value.lastUpdatedAt) : ''
      : remote?.info.updatedText || (remote?.status.source === 'invidious' && remote.info.updatedAt ? updatedText(remote.info.updatedAt) : '')
    const views = remote?.info.viewCount
    const first = [
      videosText(videoCount(), isMix && hasMore.value ? '+' : ''),
      ...(views != null && views > 0 && !store.getters.getHideVideoViews ? [viewsText(views)] : []),
      ...(updated ? [remote?.status.source === 'local' && !own ? updated : `${t('Playlist.Last Updated On')} ${updated}`] : []),
    ].join(' - ')
    if (remote?.listedSeason.value) return [{ text: first }]
    const timed = shownVideos.value.filter(video => typeof video.lengthSeconds === 'number')
    const total = timed.reduce((sum, video) => sum + video.lengthSeconds, 0)
    const { text, regular } = durationTexts(total, timed.reduce((sum, video) => sum + secondsAtSpeed(video, { tabId: input.tab, playlist: () => playlist.value }), 0))
    const line = (/** @type {string} */ duration) => t('User Playlists.TotalTimePlaylist', {
      duration: `${timed.length < shownVideos.value.length ? '~' : ''}${duration}${hasMore.value ? '+' : ''}`,
    })
    return [{ text: first }, { text: line(text), regular: regular && line(regular) }]
  }

  // Picked once for each list, so that the page does not change on its own.
  const ownStart = computed(() => shownVideos.value[playlist.value?.shuffleByDefault === true ? Math.floor(Math.random() * shownVideos.value.length) : 0])

  /** The video that starts the playlist. */
  function startRoute() {
    if (own) {
      const video = ownStart.value
      if (!video) return undefined
      const listQuery = { playlistId: id, playlistType: 'user', playlistItemId: video.playlistItemId }
      return isExternalMediaHistoryId(video.videoId)
        ? { path: '/external-media', query: { url: video.videoId, ...listQuery } }
        : { path: `/watch/${video.videoId}`, query: listQuery }
    }
    const video = availableVideos.value[0]
    return video ? { path: `/watch/${video.videoId}`, query: { playlistId: id, ...(sortOrder.value === SORT_BY_VALUES.Custom ? {} : { playlistSortOrder: sortOrder.value }) } } : undefined
  }

  const downloadableVideos = () => {
    if (own) return shownVideos.value.filter(video => !isExternalMediaHistoryId(video.videoId))
    return isMix ? availableVideos.value : shownVideos.value
  }

  function downloadTarget() {
    // A mix would download without an end.
    const listed = own || isMix
    const ids = listed ? downloadableVideos().map(video => video.videoId) : []
    return {
      playlistId: listed ? '' : id,
      playlistKey: id,
      videoIds: ids,
      isPlaylist: true,
      videoCount: listed ? ids.length : videoCount(),
      title: title(),
      thumbnail: thumbnail() ?? undefined,
    }
  }

  async function toggleSaved() {
    if (own || saving.value || !remote) return
    saving.value = true
    try {
      if (isSaved()) {
        await removeSavedPlaylist(id)
      } else {
        const details = remote.bookmarkDetails()
        if (!await store.dispatch('savePlaylistBookmark', createPlaylistBookmark(/** @type {any} */ ({ id, ...details, thumbnailUrl: input.thumbnail || details.thumbnailUrl })))) playlistFailed()
      }
    } finally {
      saving.value = false
    }
  }

  async function addToQueue() {
    if (queueing.value) {
      cancelQueueing?.()
      return
    }
    if (own || isMix) {
      queuePlaylist(availableVideos.value, { id, type: own ? 'user' : '' })
      return
    }
    queueing.value = true
    const loading = loadPlaylistVideos(id, { icon: ['fas', 'add-to-queue'], message: t('User Playlists.Background Tasks.Loading videos from {playlistName}', { playlistName: title() }) })
    cancelQueueing = loading.cancel
    const loaded = await loading.promise
    cancelQueueing = null
    queueing.value = false
    if (!loaded) return
    const order = sortOrder.value
    queuePlaylist(order === SORT_BY_VALUES.Custom ? loaded : getSortedPlaylistItems(isDurationSortOrder(order) ? withLengths(loaded).items : loaded, order, locale()), { id, type: '' })
  }

  function copyPlaylist() {
    const defaults = {
      title: channelName() === '' ? title() : `${title()} | ${channelName()}`,
      description: own ? playlist.value?.description ?? '' : remote?.info.description ?? '',
      sourcePlaylistId: own ? playlist.value?.sourcePlaylistId : id,
    }
    if (isMix) return openSheet('addToPlaylists', { videos: availableVideos.value, defaults })
    return openSheet('addToPlaylists', own ? { playlistId: id, defaults } : { remotePlaylistId: id, title: title(), videoCount: videoCount(), defaults })
  }

  /** The buttons of the header. */
  function headerActions() {
    const { getters } = store
    const target = downloadTarget()
    return [
      ...(own ? [{ actionId: 'edit', label: t('User Playlists.Edit Playlist Info'), shortLabel: t('User Playlists.Edit'), icon: ['fas', 'pen-to-square'], run: () => openSheet('editPlaylist', { page: page.id }) }] : []),
      ...(!own && !getters.getHidePlaylists
        ? [{
            actionId: 'save',
            label: isSaved() ? t('User Playlists.Remove Saved Playlist') : t('User Playlists.Save Playlist'),
            shortLabel: t('User Playlists.Save'),
            icon: isSaved() ? ['fas', 'bookmark'] : ['far', 'bookmark'],
            pressed: isSaved(),
            enabled: !saving.value,
            run: toggleSaved,
          }]
        : []),
      ...(videoCount() > 0 ? [{ actionId: 'queue', label: t('Playlist.Add Playlist to Queue'), shortLabel: t('Video.Add to Queue'), icon: ['fas', 'add-to-queue'], run: addToQueue }] : []),
      ...(supportsYtDlp && getters.getEnableDownloads && target.videoCount > 0
        ? [{
            ...downloadMenuItem({
              label: t('Downloads.Download Playlist'),
              actionId: 'download',
              target: () => target,
              customize: () => /** @type {any} */ (openSheet('download', { ...target, playlistPage: page.id })),
              t,
              locale: /** @type {any} */ (i18n.global.locale),
            }),
            shortLabel: t('Downloads.Download'),
          }]
        : []),
    ]
  }

  /** The buttons of the header, and the entries of the More menu. */
  function menu() {
    const { getters } = store
    const hasVideos = videoCount() > 0
    const pinnedTop = getters.getUserPlaylistsPinnedIds.includes(id)
    const pinnedNavigation = getters.getPinnedPlaylistIds.includes(id)
    const isTarget = getters.getQuickBookmarkPlaylist?._id === id
    const youTubeId = playlist.value?.youTube?.playlistId
    const linkedId = youTubeId ?? playlist.value?.sourcePlaylistId
    const duplicates = own && playlist.value ? countDuplicates(playlist.value.videos) : 0
    const watched = own && playlist.value ? countWatched(playlist.value.videos) : 0
    const separator = { type: 'separator' }
    /** @type {any[]} */
    const items = []
    if (own || isSaved()) {
      items.push({
        label: pinnedNavigation ? t('User Playlists.Unpin from Navigation') : t('User Playlists.Pin to Navigation'),
        icon: ['fas', pinnedNavigation ? 'thumbtack-slash' : 'thumbtack'],
        run: () => setPlaylistPinned(id, 'navigation', !pinnedNavigation),
      }, {
        label: pinnedTop ? t('User Playlists.Unpin from Top of Playlists') : t('User Playlists.Pin to Top of Playlists'),
        icon: ['fas', 'arrow-up-to-line'],
        run: () => setPlaylistPinned(id, 'top', !pinnedTop),
      })
    }
    if (own) {
      items.push({
        label: isTarget ? t('User Playlists.Quick Bookmark Enabled') : t('User Playlists.Enable Quick Bookmark With This Playlist'),
        icon: isTarget ? getters.getQuickBookmarkIcon : ['far', 'bookmark'],
        enabled: !isTarget,
        run: () => { setQuickBookmarkTarget(id) },
      })
    }
    items.push(separator)
    if (hasVideos && !getters.getHidePlaylists) items.push({ label: t('User Playlists.Copy Playlist'), icon: ['fas', 'copy'], run: copyPlaylist })
    if (own && linkedId) {
      items.push({
        label: t('Context Menu.Copy YouTube Link'),
        icon: ['fab', 'youtube'],
        run: async () => { await copyToClipboard(`https://www.youtube.com/playlist?list=${encodeURIComponent(linkedId)}`) },
      })
    }
    if (own && playlist.value?.sourcePlaylistId) {
      items.push({ label: t('User Playlists.Add Missing Videos'), icon: ['fas', 'playlist-merge'], enabled: !addingMissingVideos.has(id), run: () => { addMissingPlaylistVideos(id) } })
    }
    if (own && hasVideos) items.push({ label: t('User Playlists.Export Playlist'), icon: ['fas', 'export'], run: () => openSheet('exportPlaylist', { page: page.id }) })
    if (preload.available() && hasVideos) {
      items.push({
        label: preload.pending.value ? t('Playlist.Preloading Playlist') : preload.complete.value ? t('Playlist.Playlist Already Preloaded') : t('Playlist.Preload Playlist'),
        icon: ['fas', 'forward'],
        enabled: !preload.pending.value && !preload.complete.value,
        run: () => {
          // YouTube's playlists only load their first page before, so their reported total counts too.
          const count = Math.max(videoCount(), videos.value.length)
          if (getters.getConfirmLargePlaylistPreload && count > PLAYLIST_PRELOAD_CONFIRM_THRESHOLD) return openSheet('confirmPreload', { page: page.id, count })
          preload.start()
          return undefined
        },
      })
    }
    items.push(separator)
    if (own && hasVideos) {
      items.push({
        label: t('User Playlists.Remove Duplicate Videos'),
        icon: ['fas', 'users-slash'],
        run: () => {
          if (duplicates === 0) return playlistFailed(t('User Playlists.SinglePlaylistView.Toast["There were no videos to remove."]'))
          return ask({
            title: t('User Playlists.Remove Duplicate Videos'),
            message: t('User Playlists.Are you sure you want to remove {playlistItemCount} duplicate videos from this playlist? This cannot be undone', { playlistItemCount: duplicates }, duplicates),
            confirm: t('Yes, Delete'),
            destructive: true,
            method: 'playlists.removeDuplicates',
            input: { id },
          })
        },
      })
    }
    if (watched > 0) {
      items.push({
        label: t('User Playlists.Remove Watched Videos'),
        icon: ['fas', 'eye-slash'],
        run: () => ask({
          title: t('User Playlists.Remove Watched Videos'),
          message: t('User Playlists.Are you sure you want to remove {playlistItemCount} watched videos from this playlist? This cannot be undone', { playlistItemCount: watched }, watched),
          confirm: t('Yes, Delete'),
          destructive: true,
          method: 'playlists.removeWatched',
          input: { id },
        }),
      })
    }
    if (own && hasVideos && !unavailableVideoScans.has(id)) {
      items.push({ label: t('User Playlists.Remove Unavailable Videos'), icon: ['fas', 'link-slash'], run: () => { scanPlaylistForUnavailableVideos(id) } })
    }
    items.push(separator)
    // YouTube keeps Watch later and Liked videos.
    if (own && playlist.value && !playlist.value.protected && youTubeId !== 'WL' && youTubeId !== 'LL') {
      items.push({
        // The quick bookmark target cannot be deleted, so the label says why.
        label: isTarget ? t('User Playlists["Cannot delete the quick bookmark target playlist."]') : t('User Playlists.Delete Playlist'),
        icon: ['fas', 'trash'],
        destructive: true,
        enabled: !isTarget,
        run: () => ask({
          title: t('User Playlists.Delete Playlist'),
          message: sendsPlaylistChangesToYouTube(playlist.value)
            ? t('User Playlists.Delete YouTube Playlist Confirmation')
            : t('User Playlists.Are you sure you want to delete this playlist? This cannot be undone'),
          confirm: t('Yes, Delete'),
          destructive: true,
          method: 'playlists.delete',
          input: { id },
        }),
      })
    }
    return { title: title(), thumbnail: thumbnail(), actions: headerActions(), items }
  }

  /** What the editor starts with. */
  function editable() {
    const current = playlist.value
    if (!current) throw new Error('This playlist does not exist')
    return {
      name: current.playlistName,
      description: current.description ?? '',
      // Only copies have a source.
      addNewSourceVideos: current.sourcePlaylistId ? current.addNewSourceVideos === true : null,
      addVideosToTop: current.addVideosToTop === true,
      shuffleByDefault: current.shuffleByDefault === true,
      audioOnly: current.audioOnly === true,
      musicMode: current.musicMode === true,
      removeWatchedVideos: current.removeWatchedVideos === true,
      removeWatchedVideosElsewhere: current.removeWatchedVideosElsewhere === true,
      removeWatchedVideosThreshold: typeof current.removeWatchedVideosThreshold === 'number' ? current.removeWatchedVideosThreshold : null,
      globalThreshold: Math.min(100, Math.max(0, Math.round(store.getters.getWatchedPercentageThreshold))),
      quickBookmarkIcon: getQuickBookmarkIconValue(current),
      customThumbnail: current.customThumbnail || null,
      defaultThumbnail: current.videos[0] ? savedThumbnail(current.videos[0]) : null,
    }
  }

  /** Why an edited name or description cannot be saved. @param {{ name?: string, description?: string }} changed */
  function editErrors({ name, description }) {
    const current = playlist.value
    const youTubeId = current?.youTube?.playlistId
    // Only changes go to YouTube, and Watch later and Liked videos keep their names and descriptions here.
    const goesToYouTube = sendsPlaylistChangesToYouTube(current) && youTubeId !== 'WL' && youTubeId !== 'LL'
    return {
      name: name === undefined ? null : playlistNameError(name, { exceptId: id, onYouTube: goesToYouTube && name !== current?.playlistName }),
      description: goesToYouTube && description !== undefined && description !== (current?.description ?? '') && isRejectedByYouTube(description)
        ? t('User Playlists.YouTube Invalid Characters', { characters: YOUTUBE_REJECTED_PLAYLIST_CHARACTERS })
        : null,
    }
  }

  /** @param {{ name?: string, [field: string]: any }} changed only the fields that the user changed */
  async function edit({ name, ...changed }) {
    const errors = editErrors({ name, description: changed.description })
    if (errors.name || errors.description) return false
    const saved = await store.dispatch('updatePlaylist', { ...changed, ...(name === undefined ? {} : { playlistName: name.trim() }), _id: id })
    if (saved) {
      showToast({ message: t('User Playlists.SinglePlaylistView.Toast["Playlist has been updated."]'), icon: ['fas', 'check'] })
      addNewSourceVideosToPlaylist(id)
    } else {
      playlistFailed()
    }
    return Boolean(saved)
  }

  function emptyText() {
    if (query.value.trim() !== '') return t('User Playlists["Empty Search Message"]')
    return remote?.listedSeason.value ? t('Playlist.Season Empty') : t('User Playlists["This playlist currently has no videos."]')
  }

  return {
    state() {
      const scan = unavailableVideoScans.get(id)
      const failure = error()
      const loadedCount = remote?.listedCount() ?? 0
      const channelId = remote?.info.channelId ?? ''
      const start = startRoute()
      const startTitle = (own ? ownStart.value : availableVideos.value[0])?.title ?? ''
      const total = Math.max(loadedCount, videoCount())
      return {
        id,
        own,
        loading: own ? !store.getters.getPlaylistsReady && !playlist.value : remote?.status.loading === true,
        error: failure,
        title: title(),
        tabTitle: failure ? t('Playlist.Playlist Title Unavailable') : [title(), channelName()].filter(Boolean).join(' | '),
        description: linkedText(own ? playlist.value?.description ?? '' : remote?.info.description ?? ''),
        thumbnail: thumbnail(),
        statistics: statistics(),
        channel: channelId || channelName()
          ? { id: channelId || undefined, name: channelName(), avatars: [remote?.info.channelThumbnail || null], route: channelId && !store.getters.getDisableChannelLinks ? `/channel/${channelId}` : undefined }
          : null,
        source: own && playlist.value?.sourcePlaylistId ? { id: playlist.value.sourcePlaylistId, label: t('User Playlists.Source Playlist') } : null,
        videoCount: videoCount(),
        start: start && `${start.path}?${new URLSearchParams(/** @type {any} */ (Object.fromEntries(Object.entries(start.query).filter(([, value]) => value))))}`,
        startTitle,
        queueing: queueing.value || addingMissingVideos.has(id),
        canShare: !own && !store.getters.getHideSharingActions,
        actions: headerActions().map(shownEntry),
        hasMenu: own || isSaved() || (videoCount() > 0 && (!store.getters.getHidePlaylists || preload.available())),
        scan: scan ? { checked: scan.checked, total: scan.total } : null,
        sort: { value: sortOrder.value, options: sortOrders.value.map(value => ({ value, label: playlistSortLabel(value, own), icon: iconName(getIconForSortPreference(value)) })) },
        sorting: waitsForSort.value && !remote?.listedSeason.value ? t('Playlist.Sort Loading Progress', { loaded: formatNumber(loadedCount), total: formatNumber(total) }) : null,
        // A show with one season would list the same episodes either way.
        seasons: remote && remote.seasons.value.length > 1
          ? { value: remote.listedSeason.value, options: [{ value: '', label: t('Playlist.All Seasons') }, ...remote.seasons.value.map(entry => ({ value: entry.season, label: entry.title }))] }
          : null,
        seasonLoading: remote?.status.seasonLoading === true,
        seasonError: remote?.status.seasonError ?? null,
        notice: remote?.info.hidesUnavailable && !noticeClosed.value ? t('Playlist.Unavailable videos are hidden') : null,
        query: query.value,
        searching: search.searching.value || (query.value.trim() !== '' && canLoadRest()),
        canReorder: canReorder.value,
        empty: emptyText(),
        list: listInfo(list),
      }
    },
    /** @param {any} next */
    update(next) {
      show.value = next.show === true
      season.value = next.season ?? season.value
      remote?.reconcileSeason()
    },
    setQuery(/** @type {string} */ text) { query.value = text },
    setSort(/** @type {string} */ value) {
      if (own) store.dispatch('updatePlaylistSortOrder', { _id: id, sortOrder: value })
      else remoteSortOrder.value = value
    },
    setSeason(/** @type {string} */ value) {
      season.value = value
      remote?.reconcileSeason()
    },
    retry() {
      if (remote?.status.seasonError) return remote.listSeason()
      return remote?.status.error ? remote.load() : remote?.loadMore()
    },
    closeNotice() { noticeClosed.value = true },
    /** @param {string} playlistItemId @param {string[]} order the shown videos' new order */
    moveTo: (playlistItemId, order) => editing.moveDroppedVideo(playlistItemId, order),
    /** Saves removals that could still be undone, as the user leaves the playlist. */
    leave: () => editing.removePendingVideos(),
    cancelScan: () => unavailableVideoScans.get(id)?.cancel(),
    exportAs: (/** @type {'database' | 'youtube' | 'urls'} */ format) => exportPlaylist(playlist.value, availableVideos.value, format),
    startPreload: () => { preload.start() },
    menu,
    editable,
    editErrors,
    edit,
    /** The videos that the download prompt offers. */
    downloadVideos: {
      videos: downloadableVideos,
      loading: () => loadsAll.value,
      hasMore: () => hasMore.value,
      async loadAll() {
        if (loadsAll.value) return
        loadsAll.value = true
        try {
          while (canLoadRest()) await remote?.loadMore()
        } finally {
          loadsAll.value = false
        }
      },
    },
    /** Lets the watch page go on with the list without loading it again. @param {string} tab */
    cacheForWatch(tab) {
      // The watch page plays the whole show, so it loads that itself.
      const value = remote?.listedSeason.value
        ? null
        : {
            id,
            title: title(),
            totalVideoCount: remote?.info.videoCount ?? 0,
            channelName: channelName(),
            channelId: remote?.info.channelId ?? '',
            // In load order, as the watch page sorts them itself.
            items: own ? shownVideos.value : shownVideos.value.filter(video => !isVideoHiddenByPreferences(video, { membersOnlyChannelIds: store.getters.getMembersOnlyChannelIdSet })),
            sortOrder: own ? undefined : sortOrder.value,
            ...(remote?.continuationForWatch() ?? { fetchedLocalPlaylistItemCount: 0, continuationData: null, nextInvidiousPage: null }),
          }
      store.commit('setCachedPlaylist', { tabId: tab, value })
    },
  }
}
