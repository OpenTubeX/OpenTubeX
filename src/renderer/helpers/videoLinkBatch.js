import store from '../store/index'
import i18n from '../i18n/index'
import { getDataScope } from '../../datastores/handlers/dataScope.js'
import { mapConcurrently } from './concurrent-map'
import { startProgressBarOperation } from './progressBar'
import { loadVideoMetadata } from './videoMetadata'
import { copyToClipboard, openInternalPath, showToast } from './utils'

// A long list of links then sends no burst of requests.
const CONCURRENT_REQUESTS = 2

/**
 * Loads the details that the queue and playlists keep of linked videos,
 * watched ones from the history. Videos that fail to load are left out.
 * @param {string[]} videoIds
 * @returns {Promise<{ videos: { videoId: string, title: string }[], failedIds: string[] } | null>}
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
  return {
    videos: videos.filter(video => video !== null),
    failedIds: videoIds.filter((_, index) => videos[index] === null)
  }
}

/**
 * Reports pasted links that failed to load, with a button to copy them.
 * @param {string} message
 * @param {string[]} urls
 */
export function showFailedLinksToast(message, urls) {
  const { t } = i18n.global
  showToast({
    message,
    time: 10000,
    icon: ['fas', 'circle-exclamation'],
    buttons: [{
      label: urls.length === 1 ? t('Context Menu.Copy Link') : t('Context Menu.Copy Links'),
      icon: ['fas', 'copy'],
      action: () => copyToClipboard(urls.join('\n'))
    }]
  })
}

/**
 * Loads the videos, saves them, and reports those that failed to load.
 * @param {string[]} videoIds
 * @param {(videos: { videoId: string, title: string }[]) => void | Promise<void>} save
 */
async function saveLinkedVideos(videoIds, save) {
  const result = await loadLinkedVideos(videoIds)
  if (!result) return
  const { videos, failedIds } = result
  const { t } = i18n.global
  if (videos.length === 0) {
    showToast({ message: t('Share.Video Information Failed'), icon: ['fas', 'circle-exclamation'] })
    return
  }
  await save(videos)
  // The newest toast covers earlier ones, so this one comes after those of the save.
  if (failedIds.length > 0) {
    showFailedLinksToast(
      t('Search Bar.Videos Failed to Load', { count: failedIds.length }, failedIds.length),
      failedIds.map(videoId => `https://www.youtube.com/watch?v=${videoId}`)
    )
  }
}

/**
 * @param {string[]} videoIds
 */
export async function addLinkedVideosToQueue(videoIds) {
  await saveLinkedVideos(videoIds, videos => {
    store.commit('addVideosToWatchQueue', { videos })
    showToast({ message: i18n.global.t('Search Bar.Videos Added to Queue', { count: videos.length }, videos.length), icon: ['fas', 'add-to-queue'] })
  })
}

/**
 * @param {string[]} videoIds
 */
export async function addLinkedVideosToPlaylist(videoIds) {
  // Like video cards, playlists don't keep descriptions or watch progress
  await saveLinkedVideos(videoIds, videos => store.dispatch('showAddToPlaylistPromptForManyVideos', {
    videos: videos.map(({ videoId, title, author, authorId, lengthSeconds, published }) => ({
      videoId, title, author, authorId, lengthSeconds, published
    }))
  }))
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
