// @ts-check
import { rm } from 'node:fs/promises'

import { readJsonState } from './readJsonState.js'
import { writeFileAtomic } from './writeFileAtomic.js'
import { containsForbiddenText } from '../forbiddenText.js'
import { isKickSlug } from '../kickUrls.js'
import { getLiveNotificationTarget } from '../liveNotificationTargets.js'
import { fetchPlatformLiveStreams, takeNewLiveStreams } from '../platformLiveStreams.js'
import { isTwitchLogin, TWITCH_ID_PATTERN } from '../twitchUrls.js'
import { isWithinQuietHours } from '../newUploadNotifications.js'

const CHECK_INTERVAL_MS = 3 * 60_000
/** Windows configure the checks one after another when they open */
const CONFIGURE_DELAY_MS = 1000
const MAX_CHANNELS = 2000
/** @type {Record<string, (channel: { id: unknown, login: unknown }) => boolean>} */
const CHANNEL_CHECKS = {
  twitch: ({ id, login }) => typeof id === 'string' && TWITCH_ID_PATTERN.test(id) && isTwitchLogin(login),
  kick: ({ id, login }) => isKickSlug(id) && id === login
}

/**
 * @typedef {{
 *   enabled: boolean,
 *   channels: { id: string, login: string, name: string, notify?: true, blocked?: true, autoplay?: true }[],
 *   title: string,
 *   quietHours?: { start: number, end: number },
 *   forbiddenTitles?: string[]
 * }} PlatformLiveConfiguration what to check on one platform. `enabled` turns
 *   the notifications on, `notify` announces the channel's streams, `blocked`
 *   holds them back but keeps them known, `autoplay`
 *   plays them, which only Twitch has, see twitchLiveAutoplay.js,
 *   `quietHours` silences the notifications, in minutes of the day, and streams
 *   whose titles contain one of the `forbiddenTitles` aren't announced
 * @typedef {import('../platforms/types.js').PlatformItem} PlatformItem
 */

/**
 * @param {string} platform
 * @param {any} value
 * @returns {PlatformLiveConfiguration}
 */
export function normalizeLiveConfiguration(platform, value) {
  const channels = Array.isArray(value?.channels)
    ? value.channels.slice(0, MAX_CHANNELS).flatMap(channel => (
        channel && CHANNEL_CHECKS[platform](channel)
          ? [{
              id: channel.id,
              login: channel.login.toLowerCase(),
              name: typeof channel.name === 'string' && channel.name ? channel.name.slice(0, 100) : channel.login,
              ...(channel.notify === true ? { notify: /** @type {const} */ (true) } : {}),
              ...(channel.blocked === true ? { blocked: /** @type {const} */ (true) } : {}),
              ...(channel.autoplay === true ? { autoplay: /** @type {const} */ (true) } : {})
            }]
          : []
      ))
    : []
  const title = typeof value?.title === 'string' && value.title.includes('{channel}') ? value.title.slice(0, 200) : '{channel}'
  const isMinute = (/** @type {unknown} */ minute) => Number.isInteger(minute) && Number(minute) >= 0 && Number(minute) < 24 * 60
  const quietHours = isMinute(value?.quietHours?.start) && isMinute(value?.quietHours?.end)
    ? { start: value.quietHours.start, end: value.quietHours.end }
    : null
  const forbiddenTitles = Array.isArray(value?.forbiddenTitles)
    ? value.forbiddenTitles.filter((/** @type {unknown} */ text) => typeof text === 'string')
    : []
  return {
    enabled: value?.enabled === true && channels.some(channel => channel.notify),
    channels,
    title,
    ...(quietHours ? { quietHours } : {}),
    ...(forbiddenTitles.length > 0 ? { forbiddenTitles } : {})
  }
}

/**
 * The channels the checks are for: those whose streams are announced, and
 * those whose streams play on their own. The platform learns of no others.
 * @param {PlatformLiveConfiguration} configuration
 */
function getCheckedChannels(configuration) {
  return configuration.channels.filter(channel => (configuration.enabled && channel.notify) || channel.autoplay)
}

/**
 * Whether saved state lists the streams already announced per channel.
 * @param {unknown} value
 */
function hasKnownStreams(value) {
  const known = /** @type {{ known?: unknown } | null | undefined} */ (value)?.known
  return typeof known === 'object' && known !== null && !Array.isArray(known)
}

/**
 * Checks whether followed channels of a platform went live while the app runs,
 * also while it has no windows, and announces each broadcast once. `onLive` gets
 * the live streams of the checked channels, also of those whose streams play
 * on their own.
 * @param {{
 *   platform: string,
 *   file: string,
 *   fetch: (url: string, options: RequestInit) => Promise<Response>,
 *   show: (notification: { title: string, body: string, url: string, thumbnail?: string, silent: boolean, target: import('../notificationHistory.js').NotificationHistoryTarget, isWanted: () => boolean }) => Promise<unknown> | unknown,
 *   onLive?: (live: PlatformItem[], configuration: PlatformLiveConfiguration, channelIds: string[]) => void,
 *   intervalMs?: number,
 *   configureDelayMs?: number,
 *   timers?: { setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout }
 * }} options
 */
export function createPlatformLiveNotifier({
  platform, file, fetch, show, onLive, intervalMs = CHECK_INTERVAL_MS, configureDelayMs = CONFIGURE_DELAY_MS,
  timers = { setTimeout, clearTimeout }
}) {
  /** @type {PlatformLiveConfiguration} */
  let configuration = normalizeLiveConfiguration(platform, null)
  let configurationKey = ''
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null
  /** @type {Promise<void> | null} */
  let checking = null
  /** Ends the requests of a check whose channels or settings are outdated */
  let requests = new AbortController()
  let stopped = false
  /** @type {Record<string, string[]> | null} */
  let known = null

  /**
   * @returns {Promise<Record<string, string[]> | null>} `null` when notifications were turned off meanwhile
   */
  async function loadKnown() {
    if (known) return known
    // Other read errors propagate, so a later save cannot replace the streams
    // already announced and announce them all again.
    const saved = /** @type {{ known: Record<string, string[]> } | undefined} */ (
      await readJsonState(file, `${platform} live notification state`, hasKnownStreams))
    // Turning notifications off clears the streams, which the saved ones must not bring back
    if (known) return null
    known = saved?.known ?? {}
    return known
  }

  async function saveKnown() {
    try {
      await writeFileAtomic(file, JSON.stringify({ known }), { mode: 0o600 })
    } catch (error) {
      // Reload the last saved state, so the next check finds these streams again
      known = null
      throw error
    }
  }

  /**
   * @param {number} delay
   */
  function schedule(delay) {
    if (timer) timers.clearTimeout(timer)
    timer = null
    if (stopped || getCheckedChannels(configuration).length === 0) return
    timer = timers.setTimeout(() => {
      timer = null
      // A check that runs schedules the next one when it ends
      if (!checking) checking = check().finally(() => { checking = null })
    }, delay)
  }

  /**
   * The channel of a stream that is announced with the current configuration
   * @param {PlatformItem} stream
   */
  function getAnnouncedChannel(stream) {
    if (!configuration.enabled || containsForbiddenText([stream.title], configuration.forbiddenTitles ?? [])) return
    return configuration.channels.find(({ id, notify, blocked }) => id === stream.channelId && notify && !blocked)
  }

  async function check() {
    const checked = configuration
    requests = new AbortController()
    const { signal } = requests
    try {
      const channels = getCheckedChannels(checked)
      const { live, failed } = await fetchPlatformLiveStreams(platform, fetch, channels, signal)
      // Channels or notifications may have changed meanwhile, and the next
      // check, which comes soon, covers the new channels
      if (stopped || checked !== configuration) return
      onLive?.(live, checked, channels.map(channel => channel.id).filter(id => !failed.includes(id)))
      // The checks may only run for the streams that play on their own
      if (!configuration.enabled) return
      const state = await loadKnown()
      // Notifications turned off meanwhile stay off, without recreating the state.
      // Once they are on again, only a new check knows the streams that are live then.
      if (!state || !configuration.enabled) return
      // Turning a channel's notifications on again starts from the streams that are live then
      const fresh = takeNewLiveStreams(state, checked.channels.filter(channel => channel.notify).map(channel => channel.id), live, failed)
      await saveKnown()
      for (const stream of fresh) {
        // Nothing is announced once notifications are off, nor for channels unfollowed meanwhile
        const channel = getAnnouncedChannel(stream)
        const target = channel && getLiveNotificationTarget(platform, channel.login, stream.id)
        if (!target) continue
        try {
          await show({
            title: configuration.title.replaceAll('{channel}', () => channel.name),
            body: stream.title,
            url: target.query.url,
            ...(stream.thumbnail ? { thumbnail: stream.thumbnail } : {}),
            silent: isWithinQuietHours(configuration.quietHours),
            target,
            isWanted: () => getAnnouncedChannel(stream) !== undefined
          })
        } catch (error) {
          // One failed notification must not skip the others
          console.error(`Failed to announce a ${platform} stream`, error)
        }
      }
    } catch (error) {
      if (!signal.aborted) console.error(`Failed to check the live ${platform} channels`, error)
    } finally {
      schedule(checked === configuration ? intervalMs : configureDelayMs)
    }
  }

  return {
    /**
     * @param {unknown} value
     */
    async configure(value) {
      const next = normalizeLiveConfiguration(platform, value)
      const key = JSON.stringify(next)
      if (key === configurationKey) return
      configurationKey = key
      configuration = next
      requests.abort()
      try {
        if (!next.enabled) {
          // Turning notifications on again starts from the streams that are live then
          known = {}
          await rm(file, { force: true })
        }
      } catch (error) {
        // The same configuration tries again
        configurationKey = ''
        throw error
      } finally {
        // The checks for the streams that play on their own don't depend on it
        if (!checking) schedule(configureDelayMs)
      }
    },
    stop() {
      stopped = true
      requests.abort()
      if (timer) timers.clearTimeout(timer)
      timer = null
    }
  }
}
