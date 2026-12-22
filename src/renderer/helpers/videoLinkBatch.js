import store from '../store/index'
import i18n from '../i18n/index'
import { getDataScope } from '../../datastores/handlers/dataScope.js'
import { mapConcurrently } from './concurrent-map'
import { startProgressBarOperation } from './progressBar'
import { loadVideoMetadata } from './videoMetadata'
import { openInternalPath, showToast } from './utils'

// A long list of links then sends no burst of requests.
const CONCURRENT_REQUESTS = 2

/**
 * Loads the details that the queue and playlists keep of linked videos,
 * watched ones from the history. Videos that fail to load are left out.
 * @param {string[]} videoIds
 * @returns {Promise<{ videos: { videoId: string, title: string }[], failed: number } | null>}
 *   null when the profile changed meanwhile
 */
async function loadLinkedVideos(videoIds) {
  const scope = getDataScope()
  let scopeChanged = false
  const progress = startProgressBarOperation(store, {
    icon: ['fas', 'link'],
    message: i18n.global.t('Share.Loading Video Information'),
    percentage: 0
  })
  let videos
  try {
    try {
      await store.dispatch('ensureHistoryEntries', videoIds)
    } catch (error) {
      console.error(error)
    }
    let settled = 0
    videos = await mapConcurrently(videoIds, CONCURRENT_REQUESTS, async (videoId) => {
      // Another profile's history must not reach this one's queue, also when
      // its profile is shown again before the batch finishes.
      if (scope !== getDataScope()) scopeChanged = true
      if (scopeChanged) return null
      const entry = store.getters.getHistoryCacheById[videoId]
      try {
        return entry ? { ...entry, type: 'video' } : await loadVideoMetadata(videoId, new AbortController().signal)
      } catch (error) {
        console.error('Unable to load video information for a link', error)
        return null
      } finally {
        progress.update({ percentage: ++settled / videoIds.length * 100 })
      }
    })
  } finally {
    progress.finish()
  }
  if (scopeChanged || scope !== getDataScope()) return null
  const loaded = videos.filter(video => video !== null)
  return { videos: loaded, failed: videos.length - loaded.length }
}

/**
 * Loads the videos for the queue or a playlist and reports those that failed.
 * @param {string[]} videoIds
 * @returns {Promise<{ videoId: string, title: string }[] | null>} null when none loaded
 */
async function loadVideosToSave(videoIds) {
  const result = await loadLinkedVideos(videoIds)
  if (!result) return null
  const { t } = i18n.global
  if (result.videos.length === 0) {
    showToast({ message: t('Share.Video Information Failed'), icon: ['fas', 'circle-exclamation'] })
    return null
  }
  if (result.failed > 0) {
    showToast({ message: t('Search Bar.Videos Failed to Load', { count: result.failed }, result.failed), icon: ['fas', 'circle-exclamation'] })
  }
  return result.videos
}

/**
 * @param {string[]} videoIds
 */
export async function addLinkedVideosToQueue(videoIds) {
  const videos = await loadVideosToSave(videoIds)
  if (!videos) return
  store.commit('addVideosToWatchQueue', { videos })
  showToast({ message: i18n.global.t('Search Bar.Videos Added to Queue', { count: videos.length }, videos.length), icon: ['fas', 'add-to-queue'] })
}

/**
 * @param {string[]} videoIds
 */
export async function addLinkedVideosToPlaylist(videoIds) {
  const videos = await loadVideosToSave(videoIds)
  if (!videos) return
  // Like video cards, playlists don't keep descriptions or watch progress
  await store.dispatch('showAddToPlaylistPromptForManyVideos', {
    videos: videos.map(({ videoId, title, author, authorId, lengthSeconds, published }) => ({
      videoId, title, author, authorId, lengthSeconds, published
    }))
  })
}

/**
 * Opens each video in an unloaded background tab, which loads its page once
 * selected.
 * @param {string[]} videoIds
 */
export async function openLinkedVideosInTabs(videoIds) {
  // Links pasted in an incognito tab open incognito, also when another tab is
  // presented by the time the details have loaded.
  const incognito = store.getters.getTabIncognito(store.getters.getPresentedTabId)
  // Tabs opened without a title would each look it up at once. Those whose
  // title failed to load still do, and their page reports why once selected.
  const loaded = await loadLinkedVideos(videoIds)
  // Without tabs, opening them would navigate the presented tab instead.
  if (!loaded || !store.getters.getTabsEnabled) return
  const titles = new Map(loaded.videos.map(video => [video.videoId, video.title]))
  // One at a time, so the tabs keep the order of the links. Each tab opened
  // right after the current one goes before those opened earlier.
  const ordered = store.getters.getNewTabPosition === 'afterCurrent' ? videoIds.toReversed() : videoIds
  let opened = 0
  for (const videoId of ordered) {
    // The rest would replace the current page once tabs turn off
    if (!store.getters.getTabsEnabled) break
    const path = `/watch/${videoId}`
    const tab = await openInternalPath({
      path,
      // A tab whose title failed to load shows its route, as without a title,
      // but makes no further request for it until its page loads.
      title: titles.get(videoId) ?? path,
      doCreateNewTab: true,
      makeActive: false,
      lazyLoad: true,
      incognito
    })
    if (tab) opened++
  }
  if (process.env.IS_CAPACITOR && !process.env.IS_IOS && opened > 0) {
    showToast({ message: i18n.global.t('Search Bar.Opened Videos in Background Tabs', { count: opened }, opened) })
  }
}
