import store from '../store/index'
import i18n from '../i18n/index'
import { getPlatformFetch } from './platformFetch'
import { onPeriodicBackgroundTask, setPeriodicBackgroundTask } from './androidBackgroundSync.js'
import { isAppHidden } from './appVisibility'
import { getLiveStreamLocalNotificationId } from './capacitorSystemNotifications'
import { getHiddenPlatformChannelName } from './hiddenPlatformChannels'
import { deliverMobileFeedNotification } from './mobileFeedNotifications'
import { notificationThumbnailsAllowed } from './notificationHistory'
import { getNotificationQuietHours } from './notificationQuietHours'
import { applyPlatformLiveStreams, getFollowedChannels, getPlatformChannelNotifications, supportsPlatformFollows } from './platformFeed'
import { isBlockedFromNotifications } from './subscriptionFilters'
import { containsForbiddenText } from '../../forbiddenText'
import { getAndroidLiveNotification, getLiveNotificationTarget, parseLiveChannel } from '../../liveNotificationTargets'
import { fetchPlatformLiveStreams, takeNewLiveStreams } from '../../platformLiveStreams'
import { PLATFORM_METADATA } from '../../platforms/routes'

// Notifies about the streams of the channels followed on the platforms with
// `liveNotifications`. The desktop app checks in its main process, see
// main/platformLiveNotifications.js, which also plays the streams of the Twitch
// channels the user chose, and the mobile apps check here.

/**
 * @typedef {import('../../platforms/types').PlatformItem} PlatformItem
 * @typedef {{ enabled: boolean, channels: { id: string, login: string, name: string, notify?: true, blocked?: true, autoplay?: true }[], title: string, quietHours?: { start: number, end: number }, forbiddenTitles?: string[] }} PlatformLiveConfiguration
 * `notify` announces the channel's streams, except those whose titles contain one of the `forbiddenTitles`.
 * While the block lists match a channel, `blocked` holds them back, but its streams stay known
 */

const LIVE_PLATFORMS = PLATFORM_METADATA.filter(platform => platform.liveNotifications).map(platform => platform.id)
/**
 * Where the streams of each channel at the last check are, on mobile, where the app checks on its own
 * @param {string} platform
 */
const knownStreamsStorageKey = platform => `${platform}KnownStreams`
// Turning a platform's notifications off counts up, so checks that started before keep no streams.
/** @type {Record<string, number>} */
const knownStreamsGenerations = Object.fromEntries(LIVE_PLATFORMS.map(platform => [platform, 0]))
const LIVE_CHECK_INTERVAL_MS = 3 * 60_000
const isAndroid = process.env.IS_ANDROID

/**
 * Which channels of a platform to check, and how to announce their streams.
 * @param {string} platform
 * @returns {PlatformLiveConfiguration}
 */
function getLiveConfiguration(platform) {
  // The desktop app plays their streams in background tabs, see main/twitchLiveAutoplay.js
  const autoplayed = new Set(process.env.IS_ELECTRON && platform === 'twitch' && store.getters.getTabsEnabled ? store.getters.getTwitchAutoplayLiveChannels : [])
  const channels = getFollowedChannels().flatMap((channel) => {
    const { id, name, url } = channel
    const parsed = channel.platform === platform ? parseLiveChannel(url) : null
    return parsed?.platform === platform
      ? [{
          id,
          login: parsed.login,
          name,
          ...(getPlatformChannelNotifications(channel).includes('live') ? { notify: /** @type {const} */ (true) } : {}),
          ...(isBlockedFromNotifications({ author: name, authorId: getHiddenPlatformChannelName(channel) }) ? { blocked: /** @type {const} */ (true) } : {}),
          ...(autoplayed.has(id) ? { autoplay: /** @type {const} */ (true) } : {})
        }]
      : []
  })
  const quietHours = getNotificationQuietHours()
  const forbiddenTitles = store.getters.getActiveForbiddenTitles
  return {
    enabled: store.getters.getTwitchLiveNotifications && store.getters.getNotificationMode !== 'off' && channels.some(channel => channel.notify),
    channels,
    title: i18n.global.t('Subscriptions.{channel} is live', { channel: '{channel}' }),
    // For the desktop app, which announces streams in its main process
    ...(quietHours ? { quietHours } : {}),
    ...(forbiddenTitles.length > 0 ? { forbiddenTitles } : {})
  }
}

/**
 * Announces a stream on mobile, where the app checks on its own.
 * @param {string} platform
 * @param {PlatformLiveConfiguration} configuration
 * @param {PlatformItem} stream
 */
async function announceStream(platform, configuration, stream) {
  const channel = configuration.channels.find(({ id, notify, blocked }) => id === stream.channelId && notify && !blocked)
  const target = channel ? getLiveNotificationTarget(platform, channel.login, stream.id) : null
  if (!target) return
  const notification = {
    title: configuration.title.replaceAll('{channel}', () => channel.name),
    body: stream.title,
    ...(stream.thumbnail && notificationThumbnailsAllowed() ? { thumbnail: stream.thumbnail } : {})
  }
  await deliverMobileFeedNotification({
    content: notification,
    target,
    android: { ...getAndroidLiveNotification(platform, channel.login, stream.id), live: true },
    ios: { id: getLiveStreamLocalNotificationId(platform, stream.id), extra: { liveStreamTarget: target } },
    // The user can mute the channel or block the title while the mobile apps sync or check the permission
    isWanted: () => {
      const current = getLiveConfiguration(platform)
      return current.enabled && current.channels.some(({ id, notify, blocked }) => id === stream.channelId && notify && !blocked) &&
        !containsForbiddenText([stream.title], current.forbiddenTitles ?? [])
    }
  })
}

/**
 * Checks which followed channels of a platform are live while the app is in
 * use. Android also checks while the app is hidden or closed, and desktop apps
 * check in the main process.
 * @param {string} platform
 * @param {AbortSignal} [signal] ends the requests once the channels or settings are outdated
 */
async function checkPlatformLiveStreams(platform, signal) {
  const configuration = getLiveConfiguration(platform)
  if (!configuration.enabled) return
  // Only the channels with notifications, so the platform learns of no others
  const channels = configuration.channels.filter(channel => channel.notify)
  const channelIds = channels.map(channel => channel.id)
  const generation = knownStreamsGenerations[platform]
  try {
    const { live, failed } = await fetchPlatformLiveStreams(platform, getPlatformFetch(platform), channels, signal)
    await applyPlatformLiveStreams(platform, live, channelIds.filter(id => !failed.includes(id)))
    if (generation !== knownStreamsGenerations[platform]) return
    const storageKey = knownStreamsStorageKey(platform)
    let known = {}
    try {
      known = JSON.parse(localStorage.getItem(storageKey) ?? '{}') ?? {}
    } catch { }
    const fresh = takeNewLiveStreams(known, channelIds, live, failed)
    localStorage.setItem(storageKey, JSON.stringify(known))
    for (const stream of fresh) {
      // Nothing is announced once notifications are off, nor for channels unfollowed meanwhile
      const current = getLiveConfiguration(platform)
      if (!current.enabled || generation !== knownStreamsGenerations[platform]) return
      await announceStream(platform, current, stream).catch(error => console.error(`Failed to announce a ${platform} stream`, error))
    }
  } catch (error) {
    if (!signal?.aborted) console.error(`Failed to check the live ${platform} channels`, error)
  }
}

/** Whether any platform's streams are announced */
function announcesStreams() {
  return LIVE_PLATFORMS.some(platform => getLiveConfiguration(platform).enabled)
}

/**
 * Whether Android checks while the app is hidden or closed, which it does when
 * it may refresh subscriptions then.
 */
function checksWhileClosed() {
  return Boolean(isAndroid) && announcesStreams() && store.getters.getEnableClosedAppSubscriptionRefresh
}

/**
 * Checks the followed channels once in the renderer that the periodic job
 * loads while the Android app is closed.
 */
export async function checkLiveStreamsInBackground() {
  if (!supportsPlatformFollows || !checksWhileClosed()) {
    setPeriodicBackgroundTask('twitchLive', false)
    return
  }
  await Promise.all(LIVE_PLATFORMS.map(platform => checkPlatformLiveStreams(platform)))
}

/**
 * Keeps the checks of one platform configured, and checks while the app is in
 * use on mobile. Each platform has its own schedule, so that a slow one doesn't
 * hold up the others.
 * @param {string} platform
 */
function startPlatformChecks(platform) {
  let stopped = false
  let timer = null
  let lastCheck = 0
  /** @type {Promise<void> | null} */
  let running = null
  let checkAgain = false
  let requests = new AbortController()
  const isEnabled = () => getLiveConfiguration(platform).enabled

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
        if (!stopped && isEnabled() && !isAppHidden()) {
          lastCheck = Date.now()
          requests = new AbortController()
          await checkPlatformLiveStreams(platform, requests.signal)
        }
      } while (checkAgain)
    })().finally(() => { running = null })
    await running
    // Turning notifications on again checks right away, see the watcher below
    if (!stopped && isEnabled()) timer = setTimeout(check, LIVE_CHECK_INTERVAL_MS)
  }

  const stopConfiguring = store.watch(() => JSON.stringify(getLiveConfiguration(platform)), (value) => {
    const configuration = JSON.parse(value)
    if (process.env.IS_ELECTRON) {
      window.ftElectron.configurePlatformLiveNotifications(platform, configuration)
        .catch(error => console.error(`Failed to configure the ${platform} live checks`, error))
      return
    }
    requests.abort()
    if (configuration.enabled) {
      if (process.env.IS_CAPACITOR) check()
      return
    }
    // Turning notifications on again starts from the streams that are live then
    knownStreamsGenerations[platform]++
    localStorage.removeItem(knownStreamsStorageKey(platform))
    clearTimeout(timer)
    timer = null
  }, { immediate: true })

  return {
    // The checks pause while the app is hidden, and catch up when it returns
    checkWhenVisible() {
      if (!isAppHidden() && timer !== null && Date.now() - lastCheck >= LIVE_CHECK_INTERVAL_MS) check()
    },
    // A check that started before the app was hidden keeps the app awake until it ends.
    checkWhileHidden() {
      if (running) return running
      requests = new AbortController()
      running = checkPlatformLiveStreams(platform, requests.signal).finally(() => {
        running = null
        // Requested meanwhile, such as after a change of the channels
        if (checkAgain) check()
      })
      return running
    },
    stop() {
      stopped = true
      requests.abort()
      clearTimeout(timer)
      stopConfiguring()
    }
  }
}

/**
 * Keeps the live stream checks configured, and checks while the app is in use
 * on mobile. Android's periodic job checks while the app is hidden, also
 * after it was closed, if it may refresh subscriptions then.
 * @returns {() => void} stops the checks
 */
export function startPlatformLiveNotifications() {
  if (!supportsPlatformFollows) return () => {}
  let stopped = false
  const checks = LIVE_PLATFORMS.map(startPlatformChecks)
  const checkWhenVisible = () => checks.forEach(platformChecks => platformChecks.checkWhenVisible())

  let removeLiveListener = null
  let stopBackgroundChecks = null
  if (isAndroid) {
    stopBackgroundChecks = store.watch(checksWhileClosed, enabled => setPeriodicBackgroundTask('twitchLive', enabled), { immediate: true })
    // While the app is hidden, but not yet closed
    onPeriodicBackgroundTask(async () => {
      if (stopped || !checksWhileClosed()) return
      await Promise.all(checks.map(platformChecks => platformChecks.checkWhileHidden()))
    })
  }
  if (process.env.IS_ELECTRON) {
    removeLiveListener = window.ftElectron.onPlatformLiveUpdated(({ platform, live, channelIds }) => applyPlatformLiveStreams(platform, live, channelIds))
  } else if (process.env.IS_CAPACITOR) {
    // useCapacitorIntegrations opens the iOS notifications; Android shows them like uploads
    document.addEventListener('visibilitychange', checkWhenVisible)
  }

  return () => {
    stopped = true
    checks.forEach(platformChecks => platformChecks.stop())
    stopBackgroundChecks?.()
    removeLiveListener?.()
    document.removeEventListener('visibilitychange', checkWhenVisible)
  }
}
