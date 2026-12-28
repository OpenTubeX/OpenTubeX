// @ts-check
// The library part of the Apple TV app's core API: the shared store with the
// profiles, subscriptions, history and playlists, loaded as App.vue loads it.

import { nextTick, toRaw } from 'vue'
import store from '../renderer/store/index'
import i18n from '../renderer/i18n/index'
import { MAIN_PROFILE_ID } from '../constants'
import { isExternalMediaHistoryId } from '../renderer/helpers/externalMediaHistory.js'
import { setDataScope } from '../datastores/handlers/dataScope.js'
import { dataScopeLoading } from '../renderer/helpers/sync-data-scope.js'
import { refreshSubscriptionFeed } from '../renderer/helpers/subscriptionFeedRefresh.js'
import { getSubscriptionsForFeed } from '../renderer/helpers/subscription-channels'
import { subscribeToChannel, unsubscribeFromChannel } from '../renderer/helpers/channel-subscriptions.js'
import { ToastEventBus } from '../renderer/helpers/utils'
import { isVideoHiddenByPreferences } from '../renderer/helpers/subscriptionFilters'
import { hasReachedWatchedThreshold, HISTORY_MIN_PLAYBACK_SECONDS, isHistoryEntryWatched } from '../history.js'
import { blockLists, continueList, hiddenVideoKinds, rememberContinuation, thumbnailOf, toVideo } from './youtube.js'
import { emit } from './emit.js'
import { status as syncStatus } from './sync.js'

/**
 * @param {string} key
 * @param {...any} args
 * @returns {string}
 */
function t(key, ...args) {
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
  return /** @type {any} */ (i18n.global.t)(key, ...args)
}

/** @type {Promise<{ locale: string }> | null} */
let started = null

/** Loads the library like App.vue, once. */
export function start() {
  started ??= load()
  return started
}

async function load() {
  // Toasts of shared code show natively.
  ToastEventBus.addEventListener('toast-open', event => {
    const { message } = /** @type {CustomEvent} */ (event).detail ?? {}
    const text = typeof message === 'function' ? message({ elapsedMs: 0, remainingMs: 0 }) : message
    if (typeof text === 'string' && text) emit('toast', { message: text })
  })

  await store.dispatch('grabUserSettings')
  const invidiousInstances = store.dispatch('fetchInvidiousInstancesFromFile').catch(error => console.error(error))
  await store.dispatch('grabAllProfiles', t('Profile.All Channels'))
  if (store.state.settings.defaultProfile !== MAIN_PROFILE_ID) {
    const scope = store.getters.getActiveDataScope
    if (scope !== null) {
      setDataScope(scope)
      store.commit('setSubscriptionSeenVideos', '[]')
      store.commit('setSubscriptionSeenPosts', '[]')
      await store.dispatch('grabSubscriptionSeenMarks').catch(error => {
        console.error(error)
        store.dispatch('markDataScopeIncomplete', scope)
      })
    }
  }
  await store.dispatch('loadDataScope')
  await Promise.all([
    store.dispatch('grabHistory'),
    store.dispatch('grabAllPlaylists'),
    store.dispatch('grabAllSubscriptions'),
  ])
  await invidiousInstances
  if (!store.getters.getDefaultInvidiousInstance) {
    await store.dispatch('setRandomCurrentInvidiousInstance').catch(error => console.error(error))
  }

  // Profile switches load the data of the profile switched to, as in App.vue.
  store.watch(() => store.getters.getActiveDataScope, () => store.dispatch('loadDataScope'))
  // The app redraws what changed. It reloads a switched profile's data once
  // the store shows it, so that it does not read the previous profile's history.
  store.watch(() => store.getters.getActiveProfile?._id, async () => {
    await dataScopeSettled()
    emit('profileChanged', {})
  })
  // Deep watchers would walk every subscription and saved video on each change,
  // so these only read what the app shows. The store replaces the video lists,
  // apart from metadata repairs, which it counts.
  store.watch(() => store.getters.getProfileList.map(({ _id, name }) => [_id, name]),
    () => emit('profilesChanged', {}))
  // The settings that `feed` and `toVideo` read can sync on their own.
  store.watch(() => [store.getters.getHistoryCacheSorted, store.getters.getWatchedProgressSavingMode], () => emit('historyChanged', {}))
  store.watch(() => [
    store.getters.getPlaylistMetadataVersion,
    store.getters.getAllPlaylists.map(({ _id, playlistName, videos }) => [_id, playlistName, videos]),
  ], () => emit('playlistsChanged', {}))
  store.watch(() => store.getters.getActiveProfile?.subscriptions, () => emit('subscriptionsChanged', {}))
  store.watch(() => [
    store.getters.getSubscriptionVideosFeed,
    store.getters.getActiveVideosHiddenIds,
    store.getters.getActiveForbiddenTitles,
    store.getters.getHideLiveStreams,
    store.getters.getHideUpcomingPremieres,
  ], () => emit('feedChanged', {}))
  store.watch(() => store.state.settings.currentLocale, () => emit('localeChanged', {}))
  store.watch(syncStatus, status => emit('syncChanged', status))

  // As in App.vue, the app does not wait for the sync, which an unreachable
  // server would hold up until its request times out.
  store.dispatch('initializeSyncServer').catch(error => console.error('Initial sync server sync failed', error))
  return { locale: currentLocale() }
}

/** The locale the interface shows, such as `de-DE`. */
export function currentLocale() {
  return String(i18n.global.locale.value ?? 'en-US')
}

/**
 * Translations of the app's strings, which come from the shared locales.
 * @param {{ keys: string[] }} input
 */
export function messages({ keys }) {
  // The raw messages, with their placeholders such as {date}, which the app fills in.
  const locales = [currentLocale(), ...fallbackLocales(currentLocale()), 'en-US']
  /** @param {string} key */
  const raw = key => {
    for (const locale of locales) {
      let value = i18n.global.getLocaleMessage(locale)
      // Some keys are sentences, whose last period doesn't separate anything.
      for (const part of key.split(/\.(?=.)/)) value = value?.[part]
      if (typeof value === 'string') return value
    }
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
    return t(key)
  }
  return { locale: currentLocale(), messages: Object.fromEntries(keys.map(key => [key, raw(key)])) }
}

/** @param {string} locale such as `es-MX` */
function fallbackLocales(locale) {
  const base = locale.split('-')[0]
  return base === locale ? [] : [base]
}

function activeProfile() {
  return store.getters.getActiveProfile
}

export function profiles() {
  const active = activeProfile()?._id
  return store.getters.getProfileList.map(profile => ({
    id: profile._id,
    name: profile._id === MAIN_PROFILE_ID ? t('Profile.All Channels') : profile.name,
    isActive: profile._id === active,
  }))
}

/** @param {{ id: string }} input */
export async function switchProfile({ id }) {
  if (!store.getters.profileById(id)) throw new Error('This profile does not exist')
  await store.dispatch('updateActiveProfile', id)
  // The watcher in `start` loads the profile's data. The switch ends once the
  // store shows it, so that the app does not read the previous profile's history.
  await dataScopeSettled()
  return profiles()
}

/** Waits until the store shows the data of the active profile's data scope. */
export async function dataScopeSettled() {
  // The data scope watcher starts its load in the next tick.
  await nextTick()
  for (let loading = dataScopeLoading(); loading; loading = dataScopeLoading()) await loading.catch(() => {})
}

// The app reads the library outside of effects and hears of changes from the
// watchers above, so these read the raw lists. JavaScriptCore runs without a
// JIT here, where going through reactive proxies takes most of a second for
// large libraries, and every other call to the core waits.

export function subscriptions() {
  return [...(toRaw(activeProfile()?.subscriptions) ?? [])]
    .sort((a, b) => a.name.localeCompare(b.name, currentLocale()))
    .map(channel => ({ id: channel.id, name: channel.name, thumbnail: channel.thumbnail?.replace(/^\/\//, 'https://') ?? undefined, handle: channel.handle }))
}

/** @param {{ id: string, name: string, thumbnail?: string, handle?: string }} channel */
export async function subscribe(channel) {
  return await subscribeToChannel(activeProfile(), channel, t)
}

/** @param {{ id: string }} input */
export async function unsubscribe({ id }) {
  return await unsubscribeFromChannel(activeProfile(), id, t)
}

/**
 * When an empty feed last loaded each channel. The app asks for the feed again
 * with every change, so channels that failed to load wait before the next try.
 * @type {Map<string, number>}
 */
const triedChannels = new Map()
const RETRY_CHANNEL_MS = 5 * 60_000

/**
 * The newest videos of the subscribed channels, from the cache the other apps
 * keep. With `refresh`, loads the channels first, like the Refresh button.
 * @param {{ refresh?: boolean }} input
 */
export async function feed({ refresh = false }) {
  const emptyChannelIds = store.getters.getSubscriptionVideosFeed.videos.length > 0
    ? []
    : getSubscriptionsForFeed(store.getters.getActiveFeedSubscriptions, 'videos').map(channel => channel.id)
  // Channels that loaded without any videos are in the cache, too
  const isUnloaded = emptyChannelIds.some(id => !store.getters.getVideoCache[id]?.videos &&
    Date.now() - (triedChannels.get(id) ?? -Infinity) >= RETRY_CHANNEL_MS)
  if (refresh || isUnloaded) {
    const result = await refreshSubscriptionFeed('videos', { t })
    // null when another refresh was still running
    if (result !== null) for (const id of emptyChannelIds) triedChannels.set(id, Date.now())
  }
  const { videos } = store.getters.getSubscriptionVideosFeed
  // Like the feeds of the other apps, this one ignores the hidden channels.
  const { hiddenVideoIds, forbiddenTitles } = blockLists()
  const filters = { ...hiddenVideoKinds(), hiddenVideoIds, forbiddenTitles }
  return {
    items: firstMatching(toRaw(videos), video => !video.isShort && !isVideoHiddenByPreferences(video, filters), 200).map(toVideo),
    refreshedAt: store.getters.getSubscriptionVideosFeed.processedAt ?? null,
  }
}

/**
 * This app plays YouTube videos, so it leaves out the media from other sites
 * that the history and playlists also keep.
 * @param {{ videoId: string }} entry
 */
function isYouTubeVideo(entry) {
  return !isExternalMediaHistoryId(entry.videoId)
}

/**
 * The first matching items of a list that can hold tens of thousands.
 * @template T
 * @param {T[]} items
 * @param {(item: T) => boolean} matches
 * @param {number} limit
 */
function firstMatching(items, matches, limit) {
  /** @type {T[]} */
  const found = []
  for (const item of items) {
    if (found.length === limit) break
    if (matches(item)) found.push(item)
  }
  return found
}

/** The watch history, newest first. */
export function history() {
  return firstMatching(toRaw(store.getters.getHistoryCacheSorted), isYouTubeVideo, 300)
    .map(entry => ({ ...toVideo(entry), watched: isHistoryEntryWatched(entry) }))
}

/** Videos started and not finished, as in the Continue watching section. */
export function continueWatching() {
  return store.getters.getContinueWatchingHistory().filter(isYouTubeVideo).slice(0, 50).map(toVideo)
}

/**
 * Saves the position in a video, adding it to the history when it is new,
 * like the watch page, which waits for a few seconds of playback. `periodic` saves, made while the video plays, sync
 * less often, like those of the watch page. In the semi-auto mode, they leave the position out, while stopping still saves
 * it, as this app has no button for that.
 * @param {{ video: { id: string, title: string, author?: string, authorId?: string, lengthSeconds?: number, viewCount?: number, published?: number }, seconds: number, watched?: boolean, periodic?: boolean }} input
 */
export async function saveProgress({ video, seconds, watched = false, periodic = false }) {
  if (!store.getters.getRememberHistory) return
  // An entry that isn't read yet, such as after a failed load, would lose the position it keeps.
  await store.dispatch('ensureHistoryEntries', [video.id])
  const entry = store.getters.getHistoryCacheById[video.id]
  const position = Math.max(0, Math.floor(seconds))
  if (!entry && !watched && position < HISTORY_MIN_PLAYBACK_SECONDS) return
  // Marks the video watched once it reaches the threshold in the settings, like the watch page.
  watched ||= !entry?.isWatched && hasReachedWatchedThreshold(position, video.lengthSeconds ?? entry?.lengthSeconds ?? 0, store.getters.getWatchedPercentageThreshold)
  const mode = store.getters.getWatchedProgressSavingMode
  const savesPosition = mode === 'auto' || (mode === 'semi-auto' && !periodic)
  if (entry && !watched) {
    if (!savesPosition) return
    await store.dispatch(periodic ? 'updatePlaybackWatchProgress' : 'updateWatchProgress', { videoId: video.id, watchProgress: position })
    return
  }
  await store.dispatch('updateHistory', {
    ...entry,
    videoId: video.id,
    title: video.title,
    author: video.author ?? entry?.author ?? '',
    authorId: video.authorId ?? entry?.authorId ?? '',
    published: video.published ?? entry?.published ?? '',
    description: entry?.description ?? '',
    viewCount: video.viewCount ?? entry?.viewCount ?? 0,
    lengthSeconds: video.lengthSeconds ?? entry?.lengthSeconds ?? 0,
    watchProgress: savesPosition ? position : entry?.watchProgress ?? 0,
    isWatched: watched || entry?.isWatched === true,
    timeWatched: Date.now(),
    isLive: false,
    isUpcoming: false,
    type: 'video',
  })
}

/** @param {{ id: string }} input */
export async function removeFromHistory({ id }) {
  await store.dispatch('removeFromHistory', id)
}

/** @param {{ _id: string, playlistName: string, videos: { videoId: string }[] }} playlist */
function playlistSummary(playlist) {
  let videoCount = 0
  /** @type {string | undefined} */
  let firstId
  for (const video of toRaw(playlist.videos)) {
    if (!isYouTubeVideo(video)) continue
    videoCount++
    firstId ??= video.videoId
  }
  return {
    id: playlist._id,
    title: playlist.playlistName,
    videoCount,
    thumbnail: firstId ? thumbnailOf(firstId) : undefined,
    isUserPlaylist: true,
  }
}

/** The profile's own playlists. */
export function playlists() {
  return store.getters.getAllPlaylists.map(playlistSummary)
}

const USER_PLAYLIST_PAGE = 100

/**
 * @param {{ videoId: string, playlistItemId?: string }[]} videos
 * @param {number} start
 * @param {number} end
 */
function userPlaylistPage(videos, start, end) {
  return {
    // The entry tells which copy of a repeated video to remove
    items: videos.slice(start, end).map(video => ({ ...toVideo(video), playlistItemId: video.playlistItemId })),
    continuation: videos.length > end
      ? rememberContinuation('userPlaylist', { videos, scope: store.getters.getActiveDataScope }, end)
      : null,
  }
}

/**
 * The app reloads an open playlist when the library changes, and then asks for
 * as many videos as it shows.
 * @param {{ id: string, count?: number }} input
 */
export function userPlaylist({ id, count = 0 }) {
  const playlist = store.getters.getPlaylist(id)
  if (!playlist) throw new Error('This playlist does not exist')
  return {
    playlist: playlistSummary(playlist),
    videos: userPlaylistPage(toRaw(playlist.videos).filter(isYouTubeVideo), 0, Math.max(count, USER_PLAYLIST_PAGE)),
  }
}

/** @param {{ continuation: string }} input */
export async function userPlaylistMore({ continuation }) {
  return await continueList(continuation, 'userPlaylist', async ({ data: { videos, scope }, offset = 0 }) => {
    if (scope !== store.getters.getActiveDataScope) throw new Error('This list belongs to another profile')
    return userPlaylistPage(videos, offset, offset + USER_PLAYLIST_PAGE)
  })
}

/**
 * @param {{ playlistId: string, video: { id: string, title: string, author?: string, authorId?: string, lengthSeconds?: number, published?: number, viewCount?: number } }} input
 */
export async function addToPlaylist({ playlistId, video }) {
  return await store.dispatch('addVideo', {
    _id: playlistId,
    videoData: {
      videoId: video.id,
      title: video.title,
      author: video.author ?? '',
      authorId: video.authorId ?? '',
      lengthSeconds: video.lengthSeconds ?? 0,
      published: video.published ?? '',
      viewCount: video.viewCount,
      isMembersOnly: false,
    },
  })
}

/** @param {{ playlistId: string, videoId: string, playlistItemId?: string }} input */
export async function removeFromPlaylist({ playlistId, videoId, playlistItemId }) {
  await store.dispatch('removeVideo', { _id: playlistId, videoId, playlistItemId })
}

/** @param {{ videoId: string }} input */
export function playlistsContaining({ videoId }) {
  return store.getters.getAllPlaylists
    .filter(playlist => toRaw(playlist.videos).some(video => video.videoId === videoId))
    .map(playlist => playlist._id)
}
