import { computed } from 'vue'
import store from '../store/index'
import { isVideoId } from '../../sharedUtils'
import { parseDownloadTimestamp } from '../../ytDlpArguments'
import { openButtonMenu } from './buttonMenu'
import { getExternalMediaHistoryId, isLiveChannelHistoryId } from './externalMediaHistory'
import { getSyncServerDeviceIcon } from './sync-server-sessions'
import { showToast } from './utils'

/**
 * @typedef DeviceVideo
 * @property {string} videoId the ID of a YouTube video, or the address of media from another site
 * @property {string} title
 * @property {string} [tabId] the tab that plays it, whose position it continues at
 * @property {unknown} [timestamp] the position its link or route names
 */

/** The browser and Apple TV versions have no tabs to open a received video in. */
const PLATFORMS_WITHOUT_TABS = new Set(['web', 'tvos'])

/**
 * The video a tab's route plays, or null on other pages.
 * @param {string | undefined} fullPath
 */
function getRouteVideo(fullPath) {
  const url = URL.parse(fullPath ?? '', 'https://app.invalid')
  if (!url) return null
  const watchId = url.pathname.match(/^\/watch\/([^/]+)$/)?.[1]
  const videoId = url.pathname === '/external-media'
    ? getExternalMediaHistoryId(url.searchParams.get('url'))
    : isVideoId(watchId) ? watchId : null
  return videoId ? { videoId, timestamp: url.searchParams.get('timestamp') } : null
}

export function getTabDeviceMenuItem(tabs, t) {
  const videos = tabs.map(tab => {
    const video = getRouteVideo(tab.route?.fullPath)
    return video && { ...video, tabId: tab.id, title: tab.contentTitle || tab.title || tab.route.fullPath }
  })
  return videos.length === 0 || videos.includes(null) ? null : getDeviceMenuItem(videos, t)
}

/**
 * Where the downloaded section that a watch page plays starts in the video. Its
 * route names the download while it plays, and its positions count from the
 * section's start. The media page's already count from the start of the media.
 * @param {string} videoId
 * @param {string | undefined} tabId
 */
function getSectionStart(videoId, tabId) {
  if (!isVideoId(videoId)) return 0
  const downloadId = store.getters.getTabById(tabId)?.route.query?.downloadId
  return parseDownloadTimestamp(store.getters.getYtDlpDownloads[downloadId]?.retryPayload?.startTime) ?? 0
}

/**
 * Where the other device starts the video: where its tab plays, at the moment
 * its link names, or where the history says it was left.
 * @param {DeviceVideo} video
 */
async function getPosition({ videoId, tabId, timestamp }) {
  // A live stream's channel address plays whatever it streams then
  if (isLiveChannelHistoryId(videoId)) return 0
  const position = store.getters.getWatchTimestamp(tabId) ?? parseFloat(timestamp)
  if (position >= 0) return position + getSectionStart(videoId, tabId)
  if (!store.getters.getRememberHistory || store.getters.getWatchedProgressSavingMode === 'never') return 0
  // Startup may not have read the history yet
  await store.dispatch('ensureHistoryEntries', [videoId]).catch(console.error)
  const { watchProgress = 0, lengthSeconds = 0 } = store.getters.getHistoryCacheById[videoId] ?? {}
  // Like on the watch page, videos within two seconds of their end restart
  return lengthSeconds > 0 && watchProgress >= lengthSeconds - 2 ? 0 : watchProgress
}

/**
 * The menu that sends videos to another device, or null without live sync.
 * @param {DeviceVideo[]} videos
 * @param {(key: string) => string} t
 */
export function getDeviceMenuItem(videos, t) {
  if (!store.getters.getSyncServerEnabled || !store.getters.getSyncServerLiveSupported) return null
  const devices = store.getters.getSyncServerDevices.filter(device => !PLATFORMS_WITHOUT_TABS.has(device.platform))
  return {
    label: t('Settings.Sync Settings.Open On Device'),
    icon: ['fas', 'devices'],
    enabled: devices.length > 0,
    submenu: devices.map(device => ({
      label: device.name,
      icon: getSyncServerDeviceIcon(device.platform),
      enabled: true,
      async run() {
        const sentTitles = []
        for (const video of videos) {
          const { videoId, title } = video
          try {
            const position = await getPosition(video)
            await store.dispatch('sendSyncServerVideo', { recipient: device.id, videoId, title, position })
            sentTitles.push(title)
          } catch (error) {
            showToast({
              message: videos.length > 1 ? `${title}: ${error.message}` : error.message,
              icon: ['fas', 'circle-exclamation'],
            })
          }
        }
        if (sentTitles.length > 0) {
          const message = t('Settings.Sync Settings.Video Sent')
          showToast({
            message: videos.length > 1 ? `${message} (${sentTitles.length}/${videos.length}): ${sentTitles.join(', ')}` : message,
            icon: ['fas', 'devices'],
          })
        }
      },
    })),
  }
}

/**
 * The toolbar action of a video's page that lists the devices to send it to.
 * @param {() => DeviceVideo | null} getVideo
 * @param {(key: string) => string} t
 * @returns {import('vue').ComputedRef<import('../components/WatchVideoToolbar/WatchVideoToolbar.vue').ToolbarAction>}
 */
export function useDeviceToolbarAction(getVideo, t) {
  const menuItem = computed(() => {
    const video = getVideo()
    // The route keeps the time of a link until the video was watched
    const timestamp = store.getters.getTabById(video?.tabId)?.route.query?.timestamp
    return video && getDeviceMenuItem([{ ...video, timestamp }], t)
  })
  const devices = computed(() => menuItem.value?.submenu ?? [])
  return computed(() => ({
    visible: devices.value.length > 0,
    label: t('Settings.Sync Settings.Open On Device'),
    icon: ['fas', 'devices'],
    menuOnly: true,
    opensOverlay: true,
    run: trigger => openButtonMenu(trigger, devices, t('Settings.Sync Settings.Open On Device')),
  }))
}
