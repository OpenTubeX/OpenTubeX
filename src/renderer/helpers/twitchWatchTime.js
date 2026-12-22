import store from '../store/index'
import { appFetch } from './appFetch'
import { getTwitchAccount, withTwitchAccount } from './twitchAccount'
import { claimTwitchChannelPoints, fetchTwitchWatchedBroadcast, sendTwitchMinuteWatched } from '../../twitchAccount.js'

const MINUTE_MS = 60_000
// Time updates further apart than this mean stalled playback or a suspended timer, not watching.
const MAX_TICK_GAP_MS = 5000
/**
 * When each account last reported a minute of each channel. Tabs that play the
 * same stream, such as one the app plays on its own and one the user opened,
 * report each minute once.
 * @type {Map<string, number>}
 */
const lastReports = new Map()

/**
 * @param {string} login
 * @param {import('./twitchAccount').TwitchAccount} account
 */
async function reportMinute(login, account) {
  try {
    await withTwitchAccount(async ({ accessToken, id }) => {
      const broadcast = await fetchTwitchWatchedBroadcast(appFetch, accessToken, login)
      // The broadcast ended while its last segments played.
      if (!broadcast) return
      await sendTwitchMinuteWatched(appFetch, id, broadcast)
      if (broadcast.claimId) await claimTwitchChannelPoints(appFetch, accessToken, broadcast.channelId, broadcast.claimId)
    }, account)
  } catch (error) {
    console.warn('Could not report the watched minute to Twitch', error)
  }
}

/**
 * Tells Twitch about each minute the account plays a livestream, as Twitch's
 * website does, so the account earns channel points and watch streaks, and
 * claims the bonus points Twitch offers along the way.
 * @param {() => string | null} getLogin the channel of the livestream that is
 *   playing, or null while the playback does not count
 */
export function createTwitchWatchTimeReporter(getLogin) {
  /** @type {number | null} */
  let lastTick = null
  /** The account and channel the watched time is for */
  let watched = ''
  let watchedMs = 0

  return {
    /** Call on every playback time update. */
    track() {
      const login = store.getters.getTwitchAccountEarnChannelPoints ? getLogin() : null
      const account = login ? getTwitchAccount() : null
      if (!login || !account) {
        lastTick = null
        return
      }
      if (`${account.id} ${login}` !== watched) {
        watched = `${account.id} ${login}`
        watchedMs = 0
        lastTick = null
      }
      const time = Date.now()
      const elapsed = lastTick === null ? 0 : time - lastTick
      if (elapsed > 0 && elapsed <= MAX_TICK_GAP_MS) watchedMs += elapsed
      lastTick = time
      if (watchedMs < MINUTE_MS) return
      watchedMs -= MINUTE_MS
      if (time - (lastReports.get(watched) ?? -Infinity) < MINUTE_MS - MAX_TICK_GAP_MS) return
      lastReports.set(watched, time)
      reportMinute(login, account)
    },
    /** Call when playback stalls, so the time until it resumes doesn't count. */
    reset() {
      lastTick = null
    }
  }
}
