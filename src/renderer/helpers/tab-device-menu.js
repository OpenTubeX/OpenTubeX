import store from '../store/index'
import { getSyncServerDeviceIcon } from './sync-server-sessions'
import { showToast } from './utils'

export function getTabDeviceMenuItem(tabs, t) {
  const videos = tabs.map(tab => ({
    tabId: tab.id,
    videoId: tab.route?.fullPath?.match(/^\/watch\/([A-Za-z0-9_-]{11})(?:[?#]|$)/)?.[1],
    title: tab.contentTitle || tab.title || tab.route?.fullPath || '',
  }))
  return videos.length === 0 || videos.some(video => !video.videoId) ? null : getDeviceMenuItem(videos, t)
}

/**
 * The menu that sends videos to another device, or null without live sync.
 * @param {{ videoId: string, title: string, tabId?: string }[]} videos those of tabs open at the tab's position
 * @param {(key: string) => string} t
 */
export function getDeviceMenuItem(videos, t) {
  if (!store.getters.getSyncServerEnabled || !store.getters.getSyncServerLiveSupported) return null
  const devices = store.getters.getSyncServerDevices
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
        for (const { tabId, ...video } of videos) {
          try {
            const position = store.getters.getWatchTimestamp(tabId) ?? 0
            await store.dispatch('sendSyncServerVideo', { recipient: device.id, ...video, position })
            sentTitles.push(video.title)
          } catch (error) {
            showToast({
              message: videos.length > 1 ? `${video.title}: ${error.message}` : error.message,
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
