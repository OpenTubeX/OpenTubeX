import { computed, onBeforeUnmount, ref, toRaw, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../store/index'
import { getExternalMediaHistoryId, savedVideoRoute } from '../helpers/externalMediaHistory'
import { hasReachedWatchedThreshold } from '../helpers/history'
import { normalizeRemoveWatchedVideosThreshold } from '../helpers/playlist-preferences-sync'
import { fillMissingPlaylistVideoDurations, getPlaylistSortOrder, getSortedPlaylistItems, isDurationSortOrder, isSortedByYouTube, SORT_BY_VALUES } from '../helpers/playlists'
import { itemsInOrder, playlistSessionKey, queuedRoutePath, routePlaylistSessionKey, shuffleItems, updateShuffledOrder } from '../helpers/playlistSession'
import { removeVideoFromPlaylists, takeWatchedElsewhereRemovals } from '../helpers/playlistVideos'

/**
 * The user playlist that the media page plays an entry of, so it continues
 * with the playlist's next entry like the watch page does: in the order the
 * playlist shows, or the tab's shuffled one, looping when the tab loops it,
 * and removing watched entries when the playlist does. The tab also keeps
 * where the playlist continues after the watch queue interrupted it.
 * @param {{ route: import('vue-router').RouteLocationNormalizedLoaded, tabId: string, getHistoryId: () => string | null, isIncognito: () => boolean, getThumbnail: () => string | null }} options
 */
export function useMediaPagePlaylist({ route, tabId, getHistoryId, isIncognito, getThumbnail }) {
  const { locale } = useI18n()

  const playlist = computed(() => route.query.playlistType === 'user' && typeof route.query.playlistId === 'string'
    ? store.getters.getPlaylist(route.query.playlistId) ?? null
    : null)
  const playlistItemId = computed(() => typeof route.query.playlistItemId === 'string' ? route.query.playlistItemId : null)

  const orderedItems = computed(() => {
    const current = playlist.value
    if (!current) return []
    const sortOrder = getPlaylistSortOrder(current, store.getters.getUserPlaylistSortOrder)
    // Synced playlists are saved in the order YouTube lists them
    const order = isSortedByYouTube(current, sortOrder) ? SORT_BY_VALUES.Custom : sortOrder
    // Read raw, as sorting thousands of videos through reactive proxies is slow.
    // Repairs edit them in place, and everything else replaces the list.
    store.getters.getPlaylistMetadataVersion // eslint-disable-line no-unused-expressions
    const videos = toRaw(current.videos)
    const items = isDurationSortOrder(order)
      ? fillMissingPlaylistVideoDurations(videos, toRaw(store.getters.getHistoryCacheById)).items
      : videos
    const reversed = store.getters.getPlaylistReverseStates?.[`user:${current._id}`] === true
    return getSortedPlaylistItems(items, order, locale.value, reversed)
  })

  function findCurrentIndex(items) {
    const id = playlistItemId.value
    const videoId = getHistoryId()
    return id ? items.findIndex(item => item.playlistItemId === id) : items.findIndex(item => item.videoId === videoId)
  }

  // How the tab plays the playlist, shared with the watch page's playlist.
  const sessionKey = computed(() => playlist.value ? playlistSessionKey('user', playlist.value._id) : null)
  const session = computed(() => {
    const current = store.getters.getPlaylistSession(tabId)
    return current !== null && current.key === sessionKey.value ? current : null
  })

  /** @param {Partial<{ shuffle: boolean, shuffleFromDefault: boolean, loop: boolean, order: string[] | null }>} changes */
  function updateSession(changes) {
    const key = sessionKey.value
    if (key === null) return
    // Opened outside the watch page, the playlist starts with its defaults.
    const shuffleByDefault = playlist.value.shuffleByDefault === true
    const current = session.value ?? { key, shuffle: shuffleByDefault, shuffleFromDefault: shuffleByDefault, loop: false, order: null }
    store.commit('setPlaylistSession', { tabId, value: { ...current, ...changes } })
  }

  // A shuffled playlist keeps its order, with the entries added or removed
  // since. A new order starts at the playing entry, like on the watch page.
  watch([sessionKey, () => session.value?.shuffle, orderedItems], () => {
    if (sessionKey.value === null) return
    const shuffle = session.value?.shuffle ?? playlist.value.shuffleByDefault === true
    if (!shuffle) {
      if (session.value === null) updateSession({})
      return
    }
    const ids = orderedItems.value.map(item => item.playlistItemId)
    const order = session.value?.order
    if (order) {
      const updated = updateShuffledOrder(order, ids)
      if (updated !== order) updateSession({ order: updated })
      return
    }
    const index = findCurrentIndex(orderedItems.value)
    const rest = shuffleItems(ids.filter((_id, itemIndex) => itemIndex !== index))
    updateSession({ order: index === -1 ? rest : [ids[index], ...rest] })
  }, { immediate: true })

  /** The entries in the order they play */
  const playingOrder = computed(() => {
    const order = session.value?.shuffle ? session.value.order : null
    return (order && itemsInOrder(orderedItems.value, order)) ?? orderedItems.value
  })

  // The playing entry can leave the playlist, as when it is removed once
  // watched, and the next one stays the one that followed it.
  const followingItem = ref(null)
  watch([playingOrder, playlistItemId, () => route.query.url, () => session.value?.loop === true], ([items, , , loop]) => {
    const index = findCurrentIndex(items)
    if (index !== -1) {
      followingItem.value = items[index + 1] ?? (loop ? items[0] : null)
    } else if (followingItem.value && !items.some(item => item.playlistItemId === followingItem.value.playlistItemId)) {
      followingItem.value = null
    }
  }, { immediate: true })

  /** The entries that play after the playing one, such as to preload them, in the order they play */
  const upcomingItems = computed(() => {
    const items = playingOrder.value
    const index = findCurrentIndex(items)
    // The playing entry can have left the playlist, see followingItem
    const following = followingItem.value
    const start = index !== -1
      ? index + 1
      : following ? items.findIndex(item => item.playlistItemId === following.playlistItemId) : -1
    if (start === -1) return []
    // A looping playlist continues from its start, up to the playing entry
    return session.value?.loop === true
      ? [...items.slice(start), ...items.slice(0, index !== -1 ? index : start)]
      : items.slice(start)
  })

  /** The next entry, in the shape of a queued item, whose route continues the playlist */
  const nextItem = computed(() => {
    const item = followingItem.value
    const current = playlist.value
    if (!item || !current) return null
    return {
      ...item,
      route: savedVideoRoute(item.videoId, { playlistId: current._id, playlistType: 'user', playlistItemId: item.playlistItemId }),
    }
  })

  /**
   * Where the playlist that the watch queue interrupted continues once the
   * queue has played, also when the queue left the page the playlist played on.
   */
  const afterQueue = computed(() => store.getters.getPlaylistAfterQueue(tabId))
  /** The playlist's entry after the queue, in the shape of a queued item */
  const returnItem = computed(() => {
    const value = afterQueue.value
    return value ? { videoId: value.route.path, ...value.video, route: value.route } : null
  })

  // Opening anything but the route the queue opened leaves the interrupted playlist behind.
  watch(() => route.fullPath, fullPath => {
    if (afterQueue.value && afterQueue.value.queuedPath !== queuedRoutePath(fullPath)) {
      store.commit('setPlaylistAfterQueue', { tabId, value: null })
    }
  }, { immediate: true })

  /**
   * Before the watch queue plays the route of an item, the playlist that
   * plays here, or the one the queue already interrupted, continues after it.
   * @param {string} queuedFullPath
   */
  function interruptForQueue(queuedFullPath) {
    const queuedPath = queuedRoutePath(queuedFullPath)
    const autoplay = autoplayChoice.value
    const value = afterQueue.value ?? (nextItem.value && { route: nextItem.value.route, queuedPath, video: nextItem.value, autoplay, autoplayChosen: autoplay !== undefined })
    if (value) store.commit('setPlaylistAfterQueue', { tabId, value: { ...value, queuedPath } })
  }

  /**
   * The watch page's Autoplay toggle choice for the playlist that continues
   * next: the one the queue interrupted, or else this one
   */
  const autoplayChoice = computed(() => {
    if (afterQueue.value?.autoplay !== undefined) return afterQueue.value.autoplay
    const key = afterQueue.value ? routePlaylistSessionKey(afterQueue.value.route) : sessionKey.value
    return store.getters.getPlaylistAutoplay(tabId, key)
  })

  /** Leaves the queue for the playlist it interrupted */
  function takeReturnItem() {
    const value = afterQueue.value
    // The playlist keeps a choice the viewer made for the entries after the return.
    if (value?.autoplayChosen) store.commit('setPlaylistAutoplay', { tabId, key: routePlaylistSessionKey(value.route), autoplay: value.autoplay })
    store.commit('setPlaylistAfterQueue', { tabId, value: null })
  }

  // Like on the watch page, the entries of a playlist set to Music Mode play in
  // it. A profile switch replaces the playlists, but the entry that already
  // plays keeps its mode, so its speed doesn't change. An entry opened until
  // they load has no playlist yet, and gets its mode once they do. A route from
  // the navigation history can name a playlist that the entry has since left.
  let musicModeEntry = null
  watch([() => `${route.query.playlistId ?? ''}\n${playlistItemId.value ?? ''}\n${route.query.url}`, () => store.getters.getPlaylistsReady], ([entry, ready]) => {
    if (entry === musicModeEntry) return
    musicModeEntry = ready || route.query.playlistType !== 'user' ? entry : null
    // The page's own ID still names the previous media here.
    const videoId = getExternalMediaHistoryId(route.query.url)
    const listed = playlist.value?.videos.some(item => item.videoId === videoId)
    store.commit('setTabMusicModePlaylist', { tabId, playlist: listed ? playlist.value : null })
  }, { immediate: true })
  onBeforeUnmount(() => store.commit('endTabMusicModePlaylist', tabId))

  let removedEntry = null
  /** The playlists that already handled this playback as watched elsewhere, see `takeWatchedElsewhereRemovals` */
  const watchedElsewherePlaylists = new Set()
  watch(getHistoryId, () => watchedElsewherePlaylists.clear(), { flush: 'sync' })

  /** Lets a replay remove the media from other playlists again. */
  function handleRestart() {
    watchedElsewherePlaylists.clear()
  }

  /**
   * Like the watch page, removes the playing entry, and the media from the
   * playlists that also remove what is watched elsewhere, once it reaches the
   * playlist's removal threshold, or the watched threshold.
   * @param {number} seconds
   * @param {number} duration
   * @param {{ finished: boolean, playing: boolean, engaged: boolean }} state `engaged` once it has played long enough to join the history
   */
  function removeIfWatched(seconds, duration, { finished, playing, engaged }) {
    if (isIncognito()) return
    const hasWatchedEnough = (threshold = store.getters.getWatchedPercentageThreshold) =>
      finished || (playing && hasReachedWatchedThreshold(seconds, duration, threshold))
    const historyId = getHistoryId()
    const removals = engaged && historyId !== null
      ? takeWatchedElsewhereRemovals(historyId, playlist.value?._id, watchedElsewherePlaylists, hasWatchedEnough)
      : []
    // Playing it again can remove it again
    if (finished) watchedElsewherePlaylists.clear()
    const playingEntry = takeWatchedEntry(hasWatchedEnough)
    if (playingEntry) removals.unshift(playingEntry)
    if (removals.length > 0) removeVideoFromPlaylists(removals, getThumbnail())
  }

  /**
   * The entry to remove from the playlist that plays, once.
   * @param {(threshold: number | undefined) => boolean} hasWatchedEnough
   */
  function takeWatchedEntry(hasWatchedEnough) {
    const current = playlist.value
    if (current?.removeWatchedVideos !== true ||
      !hasWatchedEnough(normalizeRemoveWatchedVideosThreshold(current.removeWatchedVideosThreshold) ?? undefined)) return null
    const entry = orderedItems.value[findCurrentIndex(orderedItems.value)]
    if (!entry) return null
    const key = `${current._id}\n${entry.playlistItemId}`
    if (removedEntry === key) return null
    removedEntry = key
    return { playlist: current, video: { videoId: entry.videoId, playlistItemId: entry.playlistItemId } }
  }

  return { playlist, playlistItemId, nextItem, upcomingItems, returnItem, autoplayChoice, interruptForQueue, takeReturnItem, removeIfWatched, handleRestart }
}
