// @ts-check
import { rm } from 'node:fs/promises'

import { readJsonState } from './readJsonState.js'
import { writeFileAtomic } from './writeFileAtomic.js'
import { fetchTwitchChannels, getTwitchLiveNotificationTarget, takeNewTwitchStreams } from '../twitchFollows.js'
import { isTwitchLogin, TWITCH_ID_PATTERN } from '../twitchUrls.js'
import { isWithinQuietHours } from '../newUploadNotifications.js'

const CHECK_INTERVAL_MS = 3 * 60_000
/** Windows configure the checks one after another when they open */
const CONFIGURE_DELAY_MS = 1000
const MAX_CHANNELS = 2000

/**
 * @typedef {{
 *   enabled: boolean,
 *   channels: { id: string, login: string, name: string, notify?: true, autoplay?: true }[],
 *   title: string,
 *   quietHours?: { start: number, end: number }
 * }} TwitchLiveConfiguration `enabled` turns the notifications on, `notify`
 *   announces the channel's streams, `autoplay` plays them, see
 *   twitchLiveAutoplay.js, and `quietHours` silences the notifications, in
 *   minutes of the day
 * @typedef {import('../twitchFollows.js').TwitchFeedItem} TwitchFeedItem
 */

/**
 * @param {any} value
 * @returns {TwitchLiveConfiguration}
 */
export function normalizeTwitchLiveConfiguration(value) {
  const channels = Array.isArray(value?.channels)
    ? value.channels.slice(0, MAX_CHANNELS).flatMap(channel => (
        typeof channel?.id === 'string' && TWITCH_ID_PATTERN.test(channel.id) && isTwitchLogin(channel.login)
          ? [{
              id: channel.id,
              login: channel.login.toLowerCase(),
              name: typeof channel.name === 'string' && channel.name ? channel.name.slice(0, 100) : channel.login,
              ...(channel.notify === true ? { notify: /** @type {const} */ (true) } : {}),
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
  return { enabled: value?.enabled === true && channels.some(channel => channel.notify), channels, title, ...(quietHours ? { quietHours } : {}) }
}

/**
 * The channels the checks are for: those whose streams are announced, and
 * those whose streams play on their own. Twitch learns of no others.
 * @param {TwitchLiveConfiguration} configuration
 * @returns {string[]}
 */
export function getCheckedTwitchChannelIds(configuration) {
  return configuration.channels.filter(channel => (configuration.enabled && channel.notify) || channel.autoplay).map(channel => channel.id)
}

/**
 * Whether the checks run: for the notifications, or for the channels whose
 * streams play on their own.
 * @param {TwitchLiveConfiguration} configuration
 */
export function checksTwitchLive(configuration) {
  return getCheckedTwitchChannelIds(configuration).length > 0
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
 * Checks whether followed Twitch channels went live while the app runs, also
 * while it has no windows, and announces each broadcast once. `onLive` gets
 * the live streams of the checked channels, also of those whose streams play
 * on their own.
 * @param {{
 *   file: string,
 *   fetch: (url: string, options: RequestInit) => Promise<Response>,
 *   show: (notification: { title: string, body: string, url: string, thumbnail?: string, silent: boolean, target: import('../notificationHistory.js').NotificationHistoryTarget }) => Promise<unknown> | unknown,
 *   onLive?: (live: TwitchFeedItem[], configuration: TwitchLiveConfiguration, channelIds: string[]) => void,
 *   intervalMs?: number,
 *   configureDelayMs?: number,
 *   timers?: { setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout }
 * }} options
 */
export function createTwitchLiveNotifier({
  file, fetch, show, onLive, intervalMs = CHECK_INTERVAL_MS, configureDelayMs = CONFIGURE_DELAY_MS,
  timers = { setTimeout, clearTimeout }
}) {
  /** @type {TwitchLiveConfiguration} */
  let configuration = normalizeTwitchLiveConfiguration(null)
  let configurationKey = ''
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null
  /** @type {Promise<void> | null} */
  let checking = null
  let stopped = false
  /** @type {Record<string, string[]> | null} */
  let known = null

  async function loadKnown() {
    if (known) return known
    // Other read errors propagate, so a later save cannot replace the streams
    // already announced and announce them all again.
    const saved = /** @type {{ known: Record<string, string[]> } | undefined} */ (
      await readJsonState(file, 'Twitch live notification state', hasKnownStreams))
    known = saved?.known ?? {}
    return /** @type {Record<string, string[]>} */ (known)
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
    if (stopped || !checksTwitchLive(configuration)) return
    timer = timers.setTimeout(() => {
      timer = null
      // A check that runs schedules the next one when it ends
      if (!checking) checking = check().finally(() => { checking = null })
    }, delay)
  }

  async function check() {
    const checked = configuration
    try {
      const channelIds = getCheckedTwitchChannelIds(checked)
      // The feed shows these streams, with the channels they stream together with
      const { feed } = await fetchTwitchChannels(fetch, channelIds, { liveOnly: true, collaborations: true })
      // Channels or notifications may have changed meanwhile, and the next
      // check, which comes soon, covers the new channels
      if (stopped || checked !== configuration) return
      onLive?.(feed.live, checked, channelIds)
      // The checks may only run for the streams that play on their own
      if (!configuration.enabled) return
      const state = await loadKnown()
      // Notifications turned off meanwhile stay off, without recreating the state
      if (!configuration.enabled) return
      // Turning a channel's notifications on again starts from the streams that are live then
      const fresh = takeNewTwitchStreams(state, checked.channels.filter(channel => channel.notify).map(channel => channel.id), feed.live)
      await saveKnown()
      for (const stream of fresh) {
        // Nothing is announced once notifications are off, nor for channels unfollowed meanwhile
        const current = configuration
        if (!current.enabled) return
        const channel = current.channels.find(({ id, notify }) => id === stream.channelId && notify)
        const target = channel && getTwitchLiveNotificationTarget(channel.login, stream.id)
        if (!target) continue
        try {
          await show({
            title: current.title.replaceAll('{channel}', channel.name),
            body: stream.title,
            url: target.query.url,
            ...(stream.thumbnail ? { thumbnail: stream.thumbnail } : {}),
            silent: isWithinQuietHours(current.quietHours),
            target
          })
        } catch (error) {
          // One failed notification must not skip the others
          console.error('Failed to announce a Twitch stream', error)
        }
      }
    } catch (error) {
      console.error('Failed to check the live Twitch channels', error)
    } finally {
      schedule(checked === configuration ? intervalMs : configureDelayMs)
    }
  }

  return {
    /**
     * @param {unknown} value
     */
    async configure(value) {
      const next = normalizeTwitchLiveConfiguration(value)
      const key = JSON.stringify(next)
      if (key === configurationKey) return
      configurationKey = key
      configuration = next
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
      if (timer) timers.clearTimeout(timer)
      timer = null
    }
  }
}
