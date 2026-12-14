import { LocalNotifications } from '@capacitor/local-notifications'

import store from '../store/index'
import i18n from '../i18n/index'
import { getPlatformFetch } from './platformFetch'
import {
  deliverAndroidNotification,
  onPeriodicBackgroundTask,
  setPeriodicBackgroundTask
} from './androidBackgroundSync.js'
import { isAppHidden } from './appVisibility'
import { capacitorNotificationHistory } from './capacitorNotificationHistory'
import { getTwitchLocalNotificationId } from './capacitorSystemNotifications'
import { notificationThumbnailsAllowed, showInAppNotification } from './notificationHistory'
import { getNotificationQuietHours, isNotificationQuietTime } from './notificationQuietHours'
import { applyPlatformLiveStreams, getFollowedChannels, supportsPlatformFollows } from './platformFeed'
import {
  fetchTwitchChannels,
  getTwitchLiveNotificationTarget,
  getTwitchNotificationId,
  takeNewTwitchStreams
} from '../../twitchFollows'
import { parseTwitchChannelLogin } from '../../twitchUrls'

// Notifies about the streams of the followed Twitch channels. The desktop app
// checks in its main process, see main/twitchLiveNotifications.js, and the
// mobile apps check here.

/**
 * @typedef {import('../../platforms/types').PlatformItem} PlatformItem
 * @typedef {{ enabled: boolean, channels: { id: string, login: string, name: string }[], title: string, quietHours?: { start: number, end: number } }} TwitchLiveConfiguration
 */

/** The streams of each channel at the last check, on mobile, where the app checks on its own */
const KNOWN_STREAMS_STORAGE_KEY = 'twitchKnownStreams'
// Turning notifications off counts up, so checks that started before keep no streams.
let knownStreamsGeneration = 0
const LIVE_CHECK_INTERVAL_MS = 3 * 60_000
const isAndroid = process.env.IS_ANDROID

/**
 * @param {PlatformItem[]} live the live streams of the followed Twitch channels
 */
function applyTwitchLiveStreams(live) {
  return applyPlatformLiveStreams('twitch', live)
}

/**
 * Which channels to check, and how to announce their streams.
 * @returns {TwitchLiveConfiguration}
 */
function getLiveConfiguration() {
  const channels = getFollowedChannels().flatMap(({ platform, id, name, url }) => {
    const login = platform === 'twitch' ? parseTwitchChannelLogin(url) : null
    return login ? [{ id, login, name }] : []
  })
  const quietHours = getNotificationQuietHours()
  return {
    enabled: store.getters.getTwitchLiveNotifications && store.getters.getNotificationMode !== 'off' && channels.length > 0,
    channels,
    title: i18n.global.t('Subscriptions.{channel} is live', { channel: '{channel}' }),
    // For the desktop app, which announces streams in its main process
    ...(quietHours ? { quietHours } : {})
  }
}

/**
 * Announces a stream on mobile, where the app checks on its own.
 * @param {TwitchLiveConfiguration} configuration
 * @param {PlatformItem} stream
 */
async function announceStream(configuration, stream) {
  const channel = configuration.channels.find(({ id }) => id === stream.channelId)
  const target = channel ? getTwitchLiveNotificationTarget(channel.login, stream.id) : null
  if (!target) return
  const notification = {
    title: configuration.title.replaceAll('{channel}', channel.name),
    body: stream.title,
    ...(stream.thumbnail && notificationThumbnailsAllowed() ? { thumbnail: stream.thumbnail } : {})
  }
  if (store.getters.getNotificationMode === 'off') return
  if (isAndroid) {
    // Android shows it like an upload, or leaves it to the visible app, which
    // adds it to the history.
    await deliverAndroidNotification({
      feedType: 'twitch',
      id: getTwitchNotificationId(channel.login, stream.id),
      live: true,
      ...notification,
      silent: isNotificationQuietTime,
      history: store.getters.getNotificationMode === 'both'
    })
    return
  }
  // Checked first, as the system suspends hidden apps, also during the check,
  // so the app may be visible again once it returns
  const granted = (await LocalNotifications.checkPermissions()).display === 'granted'
  if (store.getters.getNotificationMode === 'both') {
    const [entry] = capacitorNotificationHistory.add([{ ...notification, ...target }])
    // Read on another device already
    if (!entry || entry.read) return
    if (!isAppHidden()) {
      showInAppNotification(entry)
      return
    }
  }
  if (!granted) return
  // After the checks, during which quiet time can begin
  const silent = isNotificationQuietTime()
  await LocalNotifications.schedule({
    notifications: [{
      id: getTwitchLocalNotificationId(stream.id),
      title: notification.title,
      body: notification.body,
      // Shown right away, so it needs no exact alarm, which the system would ask the user to allow
      isExactNotification: false,
      // iOS plays no sound for notifications that name none, and during quiet
      // hours adds them to the list without lighting up the screen
      ...(silent ? { interruptionLevel: /** @type {const} */ ('passive') } : {}),
      extra: { twitchLiveTarget: target }
    }]
  })
}

/**
 * Checks which followed channels are live while the app is in use. Android
 * also checks while the app is hidden or closed, and desktop apps check in the
 * main process.
 * @param {TwitchLiveConfiguration} configuration
 */
async function checkLiveStreams(configuration) {
  const channelIds = configuration.channels.map(channel => channel.id)
  const generation = knownStreamsGeneration
  try {
    const { feed } = await fetchTwitchChannels(getPlatformFetch('twitch'), channelIds, { liveOnly: true })
    await applyTwitchLiveStreams(feed.live)
    if (generation !== knownStreamsGeneration) return
    let known = {}
    try {
      known = JSON.parse(localStorage.getItem(KNOWN_STREAMS_STORAGE_KEY) ?? '{}') ?? {}
    } catch { }
    const fresh = takeNewTwitchStreams(known, channelIds, feed.live)
    localStorage.setItem(KNOWN_STREAMS_STORAGE_KEY, JSON.stringify(known))
    for (const stream of fresh) {
      // Nothing is announced once notifications are off, nor for channels unfollowed meanwhile
      const current = getLiveConfiguration()
      if (!current.enabled || generation !== knownStreamsGeneration) return
      await announceStream(current, stream).catch(error => console.error('Failed to announce a Twitch stream', error))
    }
  } catch (error) {
    console.error('Failed to check the live Twitch channels', error)
  }
}

/**
 * Whether Android checks while the app is hidden or closed, which it does when
 * it may refresh subscriptions then.
 */
function checksWhileClosed() {
  return Boolean(isAndroid) && getLiveConfiguration().enabled && store.getters.getEnableClosedAppSubscriptionRefresh
}

/**
 * Checks the followed channels once in the renderer that the periodic job
 * loads while the Android app is closed.
 */
export async function checkTwitchLiveInBackground() {
  if (!supportsPlatformFollows || !checksWhileClosed()) {
    setPeriodicBackgroundTask('twitchLive', false)
    return
  }
  await checkLiveStreams(getLiveConfiguration())
}

/**
 * Keeps the live stream checks configured, and checks while the app is in use
 * on mobile. Android's periodic job checks while the app is hidden, also
 * after it was closed, if it may refresh subscriptions then.
 * @returns {() => void} stops the checks
 */
export function startTwitchLiveNotifications() {
  if (!supportsPlatformFollows) return () => {}
  let stopped = false
  let timer = null
  let lastCheck = 0
  /** @type {Promise<void> | null} */
  let running = null
  let checkAgain = false

  // One check at a time. A check requested during another, such as after a
  // change of the channels, runs once that ends, with the configuration then.
  const check = async () => {
    clearTimeout(timer)
    timer = null
    if (running) {
      checkAgain = true
      return
    }
    running = (async () => {
      do {
        checkAgain = false
        const configuration = getLiveConfiguration()
        if (!stopped && configuration.enabled && !isAppHidden()) {
          lastCheck = Date.now()
          await checkLiveStreams(configuration)
        }
      } while (checkAgain)
    })().finally(() => { running = null })
    await running
    if (!stopped) timer = setTimeout(check, LIVE_CHECK_INTERVAL_MS)
  }
  // The checks pause while the app is hidden, and catch up when it returns
  const checkWhenVisible = () => {
    if (!isAppHidden() && timer !== null && Date.now() - lastCheck >= LIVE_CHECK_INTERVAL_MS) check()
  }

  const stopConfiguring = store.watch(() => JSON.stringify(getLiveConfiguration()), (value) => {
    const configuration = JSON.parse(value)
    if (process.env.IS_ELECTRON) {
      window.ftElectron.configureTwitchLiveNotifications(configuration)
        .catch(error => console.error('Failed to configure the Twitch live checks', error))
    } else if (!configuration.enabled) {
      // Turning notifications on again starts from the streams that are live then
      knownStreamsGeneration++
      localStorage.removeItem(KNOWN_STREAMS_STORAGE_KEY)
    }
    if (process.env.IS_CAPACITOR && configuration.enabled && !stopped) check()
  }, { immediate: true })

  let removeLiveListener = null
  let stopBackgroundChecks = null
  if (isAndroid) {
    stopBackgroundChecks = store.watch(checksWhileClosed, enabled => setPeriodicBackgroundTask('twitchLive', enabled), { immediate: true })
    // While the app is hidden, but not yet closed
    onPeriodicBackgroundTask(async () => {
      if (stopped || !checksWhileClosed()) return
      // A check that started before the app was hidden keeps the app awake until it ends.
      if (running) await running
      else await checkLiveStreams(getLiveConfiguration())
    })
  }
  if (process.env.IS_ELECTRON) {
    removeLiveListener = window.ftElectron.onTwitchLiveUpdated(applyTwitchLiveStreams)
  } else if (process.env.IS_CAPACITOR) {
    // useCapacitorIntegrations opens the iOS notifications; Android shows them like uploads
    document.addEventListener('visibilitychange', checkWhenVisible)
  }

  return () => {
    stopped = true
    clearTimeout(timer)
    stopConfiguring()
    stopBackgroundChecks?.()
    removeLiveListener?.()
    document.removeEventListener('visibilitychange', checkWhenVisible)
  }
}
