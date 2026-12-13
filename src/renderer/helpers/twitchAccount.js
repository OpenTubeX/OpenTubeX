import store from '../store/index'
import i18n from '../i18n/index'
import { ERROR_TOAST_ICON, showToast } from './utils'
import { getSettingsNotificationTarget, recordNotification, removeOverNotifications } from './notificationHistory'
import { appFetch } from './rssHub'
import { supportsYtDlp } from './ytDlpCapabilities'
import {
  fetchTwitchAccountUser,
  isTwitchAccessToken,
  pollTwitchSignIn,
  requestTwitchSignInCode,
  revokeTwitchToken,
  TwitchSignInError,
  TwitchUnauthorizedError,
  validateTwitchToken
} from '../../twitchAccount.js'
import { fetchTwitchChannelEmotes } from '../../twitchChannelEmotes.js'

export { TwitchSignInError }

/**
 * @typedef {object} TwitchAccount
 * @property {string} accessToken
 * @property {string} id
 * @property {string} login
 * @property {string} name
 * @property {string} [avatar]
 * @property {string} signInId changes with each sign-in, unlike the token safe to save elsewhere
 */

/** Twitch plays through yt-dlp, so only builds with it sign in to Twitch. */
export const supportsTwitchAccount = supportsYtDlp

/** Twitch asks apps to check their sign-ins every hour. */
const CHECK_INTERVAL_MS = 60 * 60 * 1000

/** Tokens signing out, which work started before must not use. */
const signedOutTokens = new Set()

/**
 * The account in use, unless it is signing out.
 * @returns {TwitchAccount | null}
 */
export function getTwitchAccount() {
  if (!supportsTwitchAccount) return null
  const account = store.getters.getTwitchAccount
  return isTwitchAccessToken(account?.accessToken) && !signedOutTokens.has(account.accessToken) ? account : null
}

/** @returns {string | null} */
export function getTwitchAccessToken() {
  return getTwitchAccount()?.accessToken ?? null
}

/**
 * Starts a sign-in. The user enters the code on Twitch's activation page.
 */
export function requestTwitchAccountSignInCode() {
  return requestTwitchSignInCode(appFetch)
}

/**
 * @param {number} delay
 * @param {AbortSignal} signal
 */
function wait(delay, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, delay)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Polls until the user approves the code, then saves the account.
 * @param {import('../../twitchAccount.js').TwitchSignInCode} code
 * @param {AbortSignal} signal stops polling when the user cancels
 */
export async function completeTwitchSignIn(code, signal) {
  let interval = Math.max(code.interval, 1) * 1000
  while (Date.now() < code.expiresAt) {
    await wait(interval, signal)
    const result = await pollTwitchSignIn(appFetch, code.deviceCode, signal)
    if (result === 'pending') continue
    if (result === 'slow_down') {
      interval += 5000
      continue
    }

    const { accessToken } = result
    let saved = false
    try {
      const user = await fetchTwitchAccountUser(appFetch, accessToken, signal)
      // Each sign-in asks again before changing the account's follows.
      saved = !signal.aborted &&
        await store.dispatch('updateTwitchAccountSyncFollows', false) &&
        !signal.aborted &&
        await store.dispatch('updateTwitchAccount', { accessToken, ...user, signInId: crypto.randomUUID() })
    } finally {
      // Cancelled, failed, or not saved, so Twitch can forget this sign-in too.
      if (!saved) await revokeTwitchToken(appFetch, accessToken).catch(error => console.warn(error))
    }
    if (!saved) {
      signal.throwIfAborted()
      throw new Error('Could not save the Twitch account on this device')
    }
    // Cancelled while the account saved, so undo the sign-in.
    if (signal.aborted && store.getters.getTwitchAccount?.accessToken === accessToken) {
      await signOutOfTwitchAccount().catch(error => console.error(error))
    }
    signal.throwIfAborted()
    // Signed in again, so the request to do so is over.
    removeOverNotifications(entry => entry.kind === 'twitch-signed-out')
    return
  }
  throw new TwitchSignInError('expired')
}

/**
 * Signs out on this device and ends the sign-in at Twitch.
 * @returns {Promise<boolean>} whether Twitch confirmed that the sign-in ended
 */
export async function signOutOfTwitchAccount() {
  const account = getTwitchAccount()
  // Also a sign-out whose removal was not saved, so trying again works.
  if (!account) {
    return store.getters.getTwitchAccount === null || await store.dispatch('updateTwitchAccount', null)
  }
  signedOutTokens.add(account.accessToken)
  // The sign-in ends at Twitch even when this device cannot save its removal.
  const removed = await store.dispatch('updateTwitchAccount', null).catch(error => {
    console.error(error)
    return false
  })
  let revoked = false
  try {
    revoked = await revokeTwitchToken(appFetch, account.accessToken)
  } catch (error) {
    console.warn('Could not end the Twitch sign-in', error)
  }
  if (!removed) throw new Error('Could not remove the Twitch account from this device')
  return revoked
}

/**
 * Signs out once Twitch no longer accepts the sign-in, and tells the user.
 * @param {TwitchAccount} account the sign-in Twitch refused
 */
export async function handleEndedTwitchSignIn(account) {
  if (getTwitchAccount()?.accessToken !== account.accessToken) return
  signedOutTokens.add(account.accessToken)
  const message = i18n.global.t('Settings.Twitch Account Settings.Signed out by Twitch')
  // Not removed, the account stays unused until the next start checks it again.
  const removed = await store.dispatch('updateTwitchAccount', null).catch(() => false)
  showToast({
    message: removed
      ? message
      : i18n.global.t('Settings.YouTube Account Settings.Sign Out Failed', { error: 'Could not remove the Twitch account from this device' }),
    icon: ERROR_TOAST_ICON
  })
  recordNotification({
    kind: 'twitch-signed-out',
    ...getSettingsNotificationTarget('twitch-account'),
    title: i18n.global.t('Settings.Twitch Account Settings.Signed Out'),
    body: message
  })
}

/**
 * Runs a request as the account, and signs out when Twitch no longer accepts it.
 * @template T
 * @param {(account: TwitchAccount) => Promise<T>} callback
 * @param {TwitchAccount | null} [account] the sign-in that started a longer operation
 * @returns {Promise<T>}
 */
export async function withTwitchAccount(callback, account = getTwitchAccount()) {
  if (!account) throw new Error('Not signed in to a Twitch account')
  try {
    return await callback(account)
  } catch (error) {
    if (error instanceof TwitchUnauthorizedError) await handleEndedTwitchSignIn(account)
    throw error
  }
}

/**
 * Checks that Twitch still accepts the sign-in, and takes over a new name or avatar.
 */
async function checkTwitchAccount() {
  const account = getTwitchAccount()
  if (!account) return
  try {
    const user = await withTwitchAccount(async current => {
      await validateTwitchToken(appFetch, current.accessToken)
      return await fetchTwitchAccountUser(appFetch, current.accessToken)
    }, account)
    if (getTwitchAccount()?.accessToken !== account.accessToken) return
    // A response without the avatar keeps the known one.
    const updated = { ...account, ...user }
    if (JSON.stringify(updated) !== JSON.stringify(account)) await store.dispatch('updateTwitchAccount', updated)
  } catch (error) {
    // Without a connection, the sign-in stays until Twitch can be asked.
    if (!(error instanceof TwitchUnauthorizedError)) console.warn('Could not check the Twitch sign-in', error)
  }
}

const CHANNEL_EMOTES_CACHE_MS = 10 * 60 * 1000
/** @type {Map<string, { time: number, emotes: Promise<import('../../twitchChannelEmotes.js').TwitchChannelEmotes> }>} */
const channelEmotes = new Map()

/**
 * A channel's own emotes, and the emotes the account in use can send there.
 * @param {string} channelId
 * @param {boolean} [fresh] true to ask Twitch again, for example after the account unlocked an emote
 * @returns {Promise<import('../../twitchChannelEmotes.js').TwitchChannelEmotes>}
 */
export function getTwitchChannelEmotes(channelId, fresh = false) {
  const account = getTwitchAccount()
  const key = `${account?.accessToken ?? ''} ${channelId}`
  const cached = channelEmotes.get(key)
  if (cached && !fresh && Date.now() - cached.time < CHANNEL_EMOTES_CACHE_MS) return cached.emotes
  const emotes = account
    ? withTwitchAccount(current => fetchTwitchChannelEmotes(appFetch, channelId, current.accessToken), account)
    : fetchTwitchChannelEmotes(appFetch, channelId, null)
  // Keeps only the latest channel, so the cache cannot grow.
  channelEmotes.clear()
  channelEmotes.set(key, { time: Date.now(), emotes })
  // A failed request is tried again the next time.
  emotes.catch(() => {
    if (channelEmotes.get(key)?.emotes === emotes) channelEmotes.delete(key)
  })
  return emotes
}

let checkTimer = null

/**
 * Checks the sign-in when the app starts, after each new sign-in, and every hour.
 */
export function startTwitchAccountChecks() {
  if (!supportsTwitchAccount || checkTimer !== null) return
  checkTwitchAccount()
  checkTimer = setInterval(checkTwitchAccount, CHECK_INTERVAL_MS)
}

/**
 * Shows the result of signing out.
 */
export async function signOutOfTwitchAccountWithFeedback() {
  try {
    const revoked = await signOutOfTwitchAccount()
    showToast({
      message: revoked
        ? i18n.global.t('Settings.Twitch Account Settings.Signed Out')
        : i18n.global.t('Settings.Twitch Account Settings.Revoke Failed'),
      icon: revoked ? ['fab', 'twitch'] : ERROR_TOAST_ICON
    })
  } catch (error) {
    console.error(error)
    showToast({
      message: i18n.global.t('Settings.YouTube Account Settings.Sign Out Failed', { error: error?.message ?? String(error) }),
      icon: ERROR_TOAST_ICON
    })
  }
}
