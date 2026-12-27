import store from '../store/index'
import i18n from '../i18n/index'
import { getDataScope } from '../../datastores/handlers/dataScope.js'
import { getCurrentYouTubeAccount } from './api/youtube-account'
import { subscribeToChannels } from './channel-subscriptions'
import { loadChannelSummary } from './channels'
import { mapConcurrently } from './concurrent-map'
import { createPlaylistBookmark, isValidPlaylistBookmark } from './playlist-bookmarks'
import { getPlaylistMetadata } from './playlistBookmarkRefresh'
import { startProgressBarOperation } from './progressBar'
import { decode, lookUpTitle } from './unloadedTabTitles'
import { copyToClipboard, openInternalPath, showToast } from './utils'
import { loadVideoMetadata } from './videoMetadata'

/** @typedef {import('./pastedLinks').PastedLink} PastedLink */

// A long list of links then sends no burst of requests.
const CONCURRENT_REQUESTS = 2
const REQUEST_TIMEOUT = 30_000

/**
 * Loads the details of each link, and leaves out those that fail to load.
 * @template T
 * @param {PastedLink[]} links
 * @param {(link: PastedLink, signal: AbortSignal) => Promise<T>} load
 * @param {AbortSignal} [deadline] for all links together, instead of one for each
 * @returns {Promise<{ loaded: T[], failed: PastedLink[] }>}
 */
async function loadLinks(links, load, deadline) {
  /** @type {T[]} */
  const loaded = []
  /** @type {PastedLink[]} */
  const failed = []
  if (links.length === 0) return { loaded, failed }

  const progress = startProgressBarOperation(store, {
    icon: ['fas', 'link'],
    message: i18n.global.t('Search Bar.Loading Links'),
    percentage: 0
  })
  try {
    let settled = 0
    const results = await mapConcurrently(links, CONCURRENT_REQUESTS, async (link) => {
      try {
        return { value: await load(link, deadline ?? AbortSignal.timeout(REQUEST_TIMEOUT)) }
      } catch (error) {
        console.error('Unable to load the details of a link', error)
        return null
      } finally {
        progress.update({ percentage: ++settled / links.length * 100 })
      }
    })
    results.forEach((result, index) => {
      if (result === null) failed.push(links[index])
      else loaded.push(result.value)
    })
  } finally {
    progress.finish()
  }
  return { loaded, failed }
}

/**
 * Reports links that failed to load, with a button to copy them. The newest toast
 * covers earlier ones, so this one comes after the one for the links that loaded.
 * @param {PastedLink[]} links
 */
function showFailedLinksToast(links) {
  if (links.length === 0) return
  const { t } = i18n.global
  showToast({
    message: t('Search Bar.Links Failed to Load', { count: links.length }, links.length),
    time: 10000,
    icon: ['fas', 'circle-exclamation'],
    buttons: [{
      label: links.length === 1 ? t('Context Menu.Copy Link') : t('Context Menu.Copy Links'),
      icon: ['fas', 'copy'],
      action: () => copyToClipboard(links.map(link => link.text).join('\n'))
    }]
  })
}

/**
 * Loads the details that the queue and playlists keep of linked videos,
 * watched ones from the history.
 * @param {PastedLink[]} links
 * @param {AbortSignal} [deadline]
 * @returns {Promise<{ loaded: { videoId: string, title: string }[], failed: PastedLink[] } | null>}
 *   null when the profile changed meanwhile
 */
async function loadLinkedVideos(links, deadline) {
  const scope = getDataScope()
  let scopeChanged = false
  try {
    await store.dispatch('ensureHistoryEntries', links.map(link => link.id))
  } catch (error) {
    console.error(error)
  }
  const result = await loadLinks(links, async ({ id }, signal) => {
    // Another profile's history must not reach this one's queue, also when
    // its profile is shown again before the batch finishes.
    if (scope !== getDataScope()) scopeChanged = true
    if (scopeChanged) return null
    const entry = store.getters.getHistoryCacheById[id]
    return entry ? { ...entry, type: 'video' } : await loadVideoMetadata(id, signal)
  }, deadline)
  return scopeChanged || scope !== getDataScope() ? null : result
}

/**
 * @param {PastedLink[]} links
 */
export async function addLinkedVideosToQueue(links) {
  const result = await loadLinkedVideos(links)
  if (!result) return
  const { loaded: videos, failed } = result
  if (videos.length > 0) {
    store.commit('addVideosToWatchQueue', { videos })
    showToast({ message: i18n.global.t('Search Bar.Videos Added to Queue', { count: videos.length }, videos.length), icon: ['fas', 'add-to-queue'] })
  }
  showFailedLinksToast(failed)
}

/**
 * @param {PastedLink[]} links
 */
export async function addLinkedVideosToPlaylist(links) {
  const result = await loadLinkedVideos(links)
  if (!result) return
  const { loaded: videos, failed } = result
  if (videos.length > 0) {
    // Like video cards, playlists don't keep descriptions or watch progress
    await store.dispatch('showAddToPlaylistPromptForManyVideos', {
      videos: videos.map(({ videoId, title, author, authorId, lengthSeconds, published, isMusic }) => ({
        videoId, title, author, authorId, lengthSeconds, published, ...(isMusic === true ? { isMusic } : {})
      }))
    })
  }
  showFailedLinksToast(failed)
}

/**
 * Subscribes the profile and the YouTube account that are active when this is
 * called to the linked channels.
 * @param {PastedLink[]} links
 */
export async function subscribeToLinkedChannels(links) {
  const { _id, separate } = store.getters.getActiveProfile
  const account = getCurrentYouTubeAccount()
  const savedChannels = store.getters.getSubscribedChannelsById
  const backendOptions = { preference: store.getters.getBackendPreference, fallback: store.getters.getBackendFallback }
  const { loaded, failed } = await loadLinks(links, async ({ id, query }, signal) => {
    const channel = savedChannels.get(id) ??
      await loadChannelSummary(id, query.url, backendOptions, signal)
    if (channel === null) throw new Error('There is no channel at this address')
    return channel
  })
  // A handle and an ID can link to the same channel
  const channels = [...new Map(loaded.map(channel => [channel.id, channel])).values()]
  if (channels.length > 0) await subscribeToChannels({ _id, separate }, channels, i18n.global.t, { offerGroups: true, account })
  showFailedLinksToast(failed)
}

/**
 * Saves the linked playlists that aren't saved yet to the profile that is active
 * when this is called.
 * @param {PastedLink[]} links
 */
export async function saveLinkedPlaylists(links) {
  const { t } = i18n.global
  const scope = store.getters.getActiveDataScope
  const unsaved = links.filter(link => store.getters.getPlaylistBookmark(link.id) === undefined)
  const { loaded: bookmarks, failed } = await loadLinks(unsaved, async ({ id, query }, signal) => {
    const metadata = await getPlaylistMetadata(id, signal)
    const bookmark = createPlaylistBookmark({ ...metadata, id, isShow: query.show === '1' })
    if (!isValidPlaylistBookmark(bookmark)) throw new Error('There is no playlist at this address')
    return bookmark
  })
  const count = links.length - failed.length
  if (bookmarks.length > 0 && !await store.dispatch('addPlaylistBookmarks', { scope, bookmarks })) {
    showToast({
      message: t('User Playlists.SinglePlaylistView.Toast["There was an issue with updating this playlist."]'),
      icon: ['fas', 'circle-exclamation']
    })
  } else if (count > 0) {
    showToast({ message: t('Search Bar.Playlists Saved', { count }, count), icon: ['fas', 'bookmark'] })
  }
  showFailedLinksToast(failed)
}

/**
 * The titles of the tabs that links open in, by path.
 * @param {PastedLink[]} links
 * @returns {Promise<Map<string, string> | null>} null when the profile changed meanwhile
 */
async function loadTabTitles(links) {
  const scope = getDataScope()
  // No tab opens before, also those whose titles are known
  const deadline = AbortSignal.timeout(REQUEST_TIMEOUT)
  const titles = new Map()
  const videoLinks = links.filter(link => link.type === 'video')
  if (videoLinks.length > 0) {
    const result = await loadLinkedVideos(videoLinks, deadline)
    if (!result) return null
    for (const { videoId, title } of result.loaded) titles.set(`/watch/${videoId}`, title)
  }
  for (const { type, id, path } of links) {
    if (type === 'hashtag') titles.set(path, `#${decode(id)}`)
  }
  await loadLinks(links.filter(link => link.type === 'channel' || link.type === 'playlist'), async ({ path, query }, signal) => {
    const title = await lookUpTitle(path, query, signal)
    if (title) titles.set(path, title)
  }, deadline)
  return scope === getDataScope() ? titles : null
}

/**
 * Opens each link in an unloaded background tab, which loads its page once
 * selected.
 * @param {PastedLink[]} links
 */
export async function openLinksInTabs(links) {
  // Links pasted in an incognito tab open incognito, also when another tab is
  // presented by the time the titles have loaded.
  const tabId = store.getters.getPresentedTabId
  const incognito = store.getters.getTabIncognito(tabId)
  // Tabs opened without a title would each look it up at once.
  const titles = await loadTabTitles(links)
  // Without tabs, opening them would navigate the presented tab instead.
  if (!titles || !store.getters.getTabsEnabled) return
  // One at a time, so the tabs keep the order of the links. Each tab opened
  // right after the current one goes before those opened earlier.
  const ordered = store.getters.getNewTabPosition === 'afterCurrent' ? links.toReversed() : links
  let opened = 0
  for (const { path, query } of ordered) {
    // The rest would replace the current page once tabs turn off
    if (!store.getters.getTabsEnabled) break
    const tab = await openInternalPath({
      path,
      query,
      // A tab whose title failed to load shows its route, as without a title,
      // but makes no further request for it until its page loads.
      title: titles.get(path) ?? path,
      doCreateNewTab: true,
      makeActive: false,
      lazyLoad: true,
      incognito,
      tabId
    })
    if (tab) opened++
  }
  if (process.env.IS_CAPACITOR && !process.env.IS_IOS && opened > 0) {
    showToast({ message: i18n.global.t('Search Bar.Opened Links in Background Tabs', { count: opened }, opened) })
  }
}
