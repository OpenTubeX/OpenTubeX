import { app, BrowserWindow, Notification } from 'electron'
import path from 'path'

import { IpcChannels } from '../constants'
import { getCommentNotificationTarget, getCommentWebUrl } from '../commentReplyTracking'
import { getDownloadTarget, getFeedItemNotificationTarget, isNotificationAboutRoute, parseRecordedNotification } from '../notificationHistory'
import { handleTrusted, sendToAppWindows } from './ipc'
import { getMainTranslator } from './mainTranslator'
import { supportsNativeNotifications } from './nativeNotifications'
import { createNotificationActions } from './notificationActions'
import { createNotificationHistory, createNotifier, createSystemNotificationLinks } from './notificationHistory'
import { loadNotificationImage, setNotificationImagesAllowed } from './notificationImage'
import { createAppRouteUrl } from './openUrl'
import { TabManager } from './tabs/TabManager'
import { isOpenTubeXUrl } from './utils'
import { NOTIFICATION_MODES, showsInAppNotifications } from '../notificationModes'
import { setAutomaticDownloadNotifier, showDownloadSystemNotification } from './ytDlpAutomaticDownloads'
import { setEndedDownloadListener, setFinishedDownloadListener } from './ytDlpDownloads'

/**
 * The notification history behind the bell, and the system notifications
 * that the app shows, also without windows.
 * @param {object} options
 * @param {string} options.userDataPath
 * @param {string} options.rootAppUrl the app page that in-app routes open in
 * @param {(url: string) => void} options.openUrl opens a clicked system notification's link
 * @param {(window: BrowserWindow) => void} options.showWindow brings a window to the front, also from the tray
 * @param {() => BrowserWindow | null} options.getMainWindow the window that was used last
 * @param {() => Promise<BrowserWindow | null>} options.getBackgroundWindow opens a window for system notifications when there is none
 */
export function setupNotifications({ userDataPath, rootAppUrl, openUrl, showWindow, getMainWindow, getBackgroundWindow }) {
  const notificationActions = createNotificationActions({
    async notifyWindows() {
      if (await getBackgroundWindow()) sendToAppWindows(IpcChannels.NOTIFICATION_ACTIONS_QUEUED)
    },
    getLastUsedWindow() {
      const window = getMainWindow()
      return window && !window.isDestroyed() ? window.webContents : null
    }
  })
  /** @type {WeakSet<import('electron').WebContents>} */
  const followedSenders = new WeakSet()
  /**
   * Hands the action of a window that closes or reloads to the other ones, or
   * to the next one that opens, as opening one could keep the app from quitting.
   * @param {import('electron').WebContents} sender
   */
  function releaseActionWhenGone(sender) {
    if (followedSenders.has(sender)) return
    followedSenders.add(sender)
    const release = () => {
      if (notificationActions.release(sender)) sendToAppWindows(IpcChannels.NOTIFICATION_ACTIONS_QUEUED)
    }
    sender.once('destroyed', release)
    sender.on('render-process-gone', release)
    sender.on('did-navigate', release)
  }
  app.on('browser-window-focus', (_event, window) => notificationActions.use(window.webContents))
  const systemNotificationLinks = createSystemNotificationLinks(id => notificationHistory.markRead(id))
  const notificationHistory = createNotificationHistory({
    file: path.join(userDataPath, 'notification-history.json'),
    dismissalsFile: path.join(userDataPath, 'notification-dismissals.json'),
    onChange: entries => sendToAppWindows(IpcChannels.NOTIFICATION_HISTORY_UPDATED, entries),
    onDismissalsChange: () => sendToAppWindows(IpcChannels.NOTIFICATION_DISMISSALS_UPDATED),
    onStale: entries => systemNotificationLinks.close(entries)
  })

  /** @type {import('./notificationHistory').NotificationMode} */
  let notificationMode = 'both'
  let thumbnailPreference = ''
  let blurThumbnails = false
  // Notifications show thumbnails only while every window would, so a profile
  // that hides or blurs them in one window keeps them out of notifications.
  const notificationImagesAllowed = () => {
    const shown = [...TabManager.getAll()]
      .filter(manager => !manager.browserWindow.isDestroyed())
      .map(({ profileSettings }) => profileSettings ?? {})
    return (shown.length > 0 ? shown : [{}]).every(settings => {
      const own = settingId => Object.hasOwn(settings, settingId)
      return (own('thumbnailPreference') ? settings.thumbnailPreference : thumbnailPreference) !== 'hidden' &&
        (own('blurThumbnails') ? settings.blurThumbnails : blurThumbnails) !== true
    })
  }
  setNotificationImagesAllowed(notificationImagesAllowed)
  const notify = createNotifier({
    history: notificationHistory,
    getMode: () => notificationMode,
    getForegroundWindow: () => {
      const window = BrowserWindow.getFocusedWindow()
      return window && !window.isDestroyed() && isOpenTubeXUrl(window.webContents.getURL()) ? window : null
    },
    // In-app only shows notifications in a window on screen, such as one on another display.
    getVisibleWindow: () => BrowserWindow.getAllWindows().find(window => (
      !window.isDestroyed() && window.isVisible() && !window.isMinimized() && isOpenTubeXUrl(window.webContents.getURL())
    )) ?? null,
    showInApp: (window, entry) => window.webContents.send(IpcChannels.NOTIFICATION_SHOW_IN_APP, entry),
    link: systemNotificationLinks.link
  })
  setAutomaticDownloadNotifier(notify, showWindow, getBackgroundWindow)
  // The entry that announced an automatic download's start is over once it ended,
  // which can happen while no window is open.
  setEndedDownloadListener(async id => {
    const started = (await notificationHistory.list())
      .filter(entry => entry.kind === 'download-started' && entry.query?.downloadId === String(id))
    await Promise.all(started.map(entry => notificationHistory.remove(entry.id)))
  })
  // The renderers show toasts for the downloads the user started.
  setFinishedDownloadListener(async download => {
    if (notificationMode === 'off') return
    const t = await getMainTranslator()
    const completed = download.status === 'completed'
    const notification = parseRecordedNotification({
      ...getDownloadTarget(completed ? 'completed' : 'failed', download.videoId, download.id, download.mode),
      title: completed ? t('Downloads.Download Complete') : t('Downloads.Download Failed'),
      body: completed
        ? t('Downloads.Download Complete Template', { title: download.title })
        : download.errorMessage === 'ENOENT'
          ? t('Downloads.yt-dlp Not Found')
          : t('Downloads.Download Failed Template', { title: download.title }),
      thumbnail: notificationImagesAllowed() ? download.thumbnail : undefined
    })
    if (!notification) return
    const { title, body, thumbnail, ...target } = notification
    await notify({
      title,
      body,
      thumbnail,
      target,
      hasToast: true,
      showSystemNotification: isWanted => showDownloadSystemNotification({ title, body, thumbnail, target }, isWanted)
    })
  })
  handleTrusted(IpcChannels.NOTIFICATION_HISTORY_LIST, () => notificationHistory.list(), [])
  handleTrusted(IpcChannels.NOTIFICATION_HISTORY_MARK_READ, (_event, id) => (
    id === undefined || typeof id === 'string' ? notificationHistory.markRead(id) : undefined))
  handleTrusted(IpcChannels.NOTIFICATION_HISTORY_REMOVE, (_event, id) => (
    typeof id === 'string' ? notificationHistory.remove(id) : undefined))
  handleTrusted(IpcChannels.NOTIFICATION_HISTORY_CLEAR, () => notificationHistory.clear())
  handleTrusted(IpcChannels.NOTIFICATION_DISMISSALS_GET, () => notificationHistory.getDismissals())
  handleTrusted(IpcChannels.NOTIFICATION_DISMISSALS_MERGE, (_event, dismissals) => notificationHistory.mergeDismissals(dismissals))
  handleTrusted(IpcChannels.NOTIFICATION_RECORD, (_event, value) => {
    const notification = parseRecordedNotification(value)
    // Like system notifications, the bell only keeps them while it shows.
    if (notification && showsInAppNotifications(notificationMode)) return notificationHistory.record(notification)
  })
  handleTrusted(IpcChannels.NOTIFICATION_ACTIONS_CONFIGURE, (event, buttons) => notificationActions.configure(event.sender, buttons))
  handleTrusted(IpcChannels.NOTIFICATION_ACTION_TAKE, ({ sender }, scope) => {
    releaseActionWhenGone(sender)
    return notificationActions.take(sender, scope)
  }, null)
  handleTrusted(IpcChannels.NOTIFICATION_COMMENT, (_event, notification) => {
    const target = getCommentNotificationTarget(notification?.kind, notification?.videoId, notification?.commentId, notification?.likes)
    if (!target || typeof notification.title !== 'string' || typeof notification.body !== 'string') return
    // Settles once the history entry is saved, so the renderer marks the reply, heart, or likes seen after it.
    return showUrlNotification({
      title: notification.title.slice(0, 200),
      body: notification.body.slice(0, 500),
      thumbnail: typeof notification.thumbnail === 'string' ? notification.thumbnail : undefined,
      url: getCommentWebUrl(notification.videoId, notification.commentId),
      target
    })
  })
  handleTrusted(IpcChannels.NOTIFICATION_FEED_ITEM, (_event, notification) => {
    const target = getFeedItemNotificationTarget(notification?.url)
    if (!target || typeof notification.title !== 'string' || typeof notification.body !== 'string') return
    return showUrlNotification({
      title: notification.title.slice(0, 200),
      body: notification.body.slice(0, 500),
      thumbnail: typeof notification.thumbnail === 'string' ? notification.thumbnail : undefined,
      silent: notification.silent === true,
      // Opens the item's media page, like the feed, as its link can lead anywhere
      url: createAppRouteUrl(rootAppUrl, target.path, target.query),
      target
    })
  })

  /**
   * Marks the news about what a new background tab shows read, which its page
   * leaves for when the tab is selected.
   * @param {{ path: string, query?: Record<string, unknown> }} route
   */
  async function markBackgroundTabNotificationsRead({ path, query }) {
    try {
      const entries = await notificationHistory.list()
      await Promise.all(entries.filter(entry => !entry.read && isNotificationAboutRoute(entry, path, query))
        .map(entry => notificationHistory.markRead(entry.id)))
    } catch (error) {
      console.error('Failed to mark the news of a background tab read', error)
    }
  }

  /**
   * @param {{ title: string, body: string, url: string, silent?: boolean, thumbnail?: string, createdAt?: number, target: import('../notificationHistory').NotificationHistoryTarget | null, isWanted?: () => boolean }} options
   */
  function showUrlNotification({ title, body, url, silent = false, thumbnail, createdAt, target, isWanted }) {
    return notify({ title, body, thumbnail, createdAt, target, isWanted, showSystemNotification: isStillWanted => showSystemUrlNotification({ title, body, url, silent, thumbnail, target }, isStillWanted) })
      .catch(error => console.error('Failed to show a notification', error))
  }

  const activeNotifications = new Set()

  /**
   * @param {{ title: string, body: string, url: string, silent: boolean, thumbnail?: string, target: import('../notificationHistory').NotificationHistoryTarget | null }} options
   * @param {() => boolean} isWanted whether notifications still show once the thumbnail loaded
   */
  async function showSystemUrlNotification({ title, body, url, silent, thumbnail, target }, isWanted) {
    if (!supportsNativeNotifications(Notification)) return

    const icon = await loadNotificationImage(thumbnail)
    if (!isWanted()) return
    const buttons = notificationActions.getButtons(target)
    const notification = new Notification({
      title,
      body,
      silent,
      ...(icon ? { icon } : {}),
      actions: buttons.map(({ label }) => ({ type: /** @type {const} */ ('button'), text: label }))
    })
    activeNotifications.add(notification)
    notification.once('close', () => activeNotifications.delete(notification))
    notification.once('click', () => {
      activeNotifications.delete(notification)
      openUrl(url)
    })
    notification.once('action', ({ actionIndex }) => {
      activeNotifications.delete(notification)
      buttons[actionIndex]?.run()
      // Not every system closes a notification whose button was pressed.
      notification.close()
    })
    notification.show()
    return notification
  }

  return {
    markBackgroundTabNotificationsRead,
    showUrlNotification,
    /**
     * @param {string} id
     * @param {unknown} value
     */
    applySetting(id, value) {
      switch (id) {
        case 'notificationMode':
          if (NOTIFICATION_MODES.includes(value)) notificationMode = value
          break
        case 'thumbnailPreference':
          thumbnailPreference = value
          break
        case 'blurThumbnails':
          blurThumbnails = value === true
          break
      }
    },
  }
}
