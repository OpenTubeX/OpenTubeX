import store from '../store/index'
import i18n from '../i18n/index'
import { ERROR_TOAST_ICON, showToast } from './utils'
import { getSettingsNotificationTarget, recordNotification, removeOverNotifications } from './notificationHistory'
import { appFetch } from './appFetch'
import { AccountChangedError, errorMessage } from './accountSync.js'
import { supportsYtDlp } from './ytDlpCapabilities'
import {
  fetchOdyseeAccountEmail,
  OdyseeUnauthorizedError,
  pollOdyseeSignIn,
  refreshOdyseeTokens,
  requestOdyseeSignInCode,
  revokeOdyseeSignIn
} from '../../odyseeAccount.js'
import { waitForDeviceSignIn } from '../../deviceSignIn.js'

/**
 * @typedef {import('../../odyseeAccount.js').OdyseeTokens & { email: string, signInId: string }} OdyseeAccount
 * `signInId` changes with each sign-in, unlike the tokens safe to save elsewhere
 */

/** Odysee plays through yt-dlp, so only builds with it follow channels there. */
export const supportsOdyseeAccount = supportsYtDlp

/** Renews the access token a minute early, so it cannot expire on its way. */
const TOKEN_EXPIRY_MARGIN_MS = 60_000

/**
 * The sign-in Odysee ended. When its removal can't be saved, it stays unused
 * until the next start, instead of each sync asking Odysee again.
 * @type {string | null}
 */
let endedSignInId = null

/** @returns {OdyseeAccount | null} */
export function getOdyseeAccount() {
  if (!supportsOdyseeAccount) return null
  const account = store.getters.getOdyseeAccount
  return account && account.signInId !== endedSignInId ? account : null
}

/**
 * Changes the saved account, unless its sign-in ended or was replaced
 * meanwhile, also in another window.
 * @param {OdyseeAccount} account
 * @param {(saved: OdyseeAccount) => OdyseeAccount | null} edit
 * @returns {Promise<OdyseeAccount | null>} the saved account before the edit,
 * or null when its sign-in was no longer the saved one
 */
async function editOdyseeAccount(account, edit) {
  let saved = null
  // Runs for the account this window shows, and then for the saved one
  const updated = await store.dispatch('updateOdyseeAccount', current => {
    saved = current?.signInId === account.signInId ? current : null
    return saved ? edit(saved) : current
  })
  if (!updated) throw new Error('Could not save the Odysee account on this device')
  return saved
}

/**
 * Starts a sign-in. The user approves the code on Odysee's activation page.
 */
export function requestOdyseeAccountSignInCode() {
  return requestOdyseeSignInCode(appFetch)
}

/**
 * Polls until the user approves the code, then saves the account.
 * @param {import('../../odyseeAccount.js').OdyseeSignInCode} code
 * @param {AbortSignal} signal stops polling when the user cancels
 */
export async function completeOdyseeSignIn(code, signal) {
  const tokens = await waitForDeviceSignIn(code, () => pollOdyseeSignIn(appFetch, code.deviceCode, signal), signal)
  const signInId = crypto.randomUUID()
  let saved = false
  try {
    const email = await fetchOdyseeAccountEmail(appFetch, tokens.accessToken, signal)
    // Each sign-in asks again before following the account's channels here.
    saved = !signal.aborted &&
      await store.dispatch('updateOdyseeAccountSyncFollows', false) &&
      !signal.aborted &&
      await store.dispatch('updateOdyseeAccount', { ...tokens, email, signInId })
  } finally {
    // Cancelled, failed, or not saved, so Odysee can forget this sign-in too.
    if (!saved) await revokeOdyseeSignIn(appFetch, tokens.refreshToken).catch(error => console.warn(error))
  }
  if (!saved) {
    signal.throwIfAborted()
    throw new Error('Could not save the Odysee account on this device')
  }
  // Cancelled while the account saved, so undo the sign-in.
  if (signal.aborted && getOdyseeAccount()?.signInId === signInId) {
    await signOutOfOdyseeAccount().catch(error => console.error(error))
  }
  signal.throwIfAborted()
  // Signed in again, so the request to do so is over.
  removeOverNotifications(entry => entry.kind === 'odysee-signed-out')
}

/**
 * Signs out on this device and ends the sign-in at Odysee.
 * @returns {Promise<boolean>} whether Odysee confirmed that the sign-in ended
 */
async function signOutOfOdyseeAccount() {
  const account = getOdyseeAccount()
  // Another window can have renewed the tokens, or signed out and ended them.
  const saved = account && await editOdyseeAccount(account, () => null)
  if (!saved) return true
  try {
    await revokeOdyseeSignIn(appFetch, saved.refreshToken)
    return true
  } catch (error) {
    console.warn('Could not end the Odysee sign-in', error)
    return false
  }
}

/**
 * Shows the result of signing out.
 */
export async function signOutOfOdyseeAccountWithFeedback() {
  try {
    const revoked = await signOutOfOdyseeAccount()
    showToast({
      message: revoked
        ? i18n.global.t('Settings.Odysee Account Settings.Signed Out')
        : i18n.global.t('Settings.Odysee Account Settings.Revoke Failed'),
      icon: revoked ? ['fab', 'odysee'] : ERROR_TOAST_ICON
    })
  } catch (error) {
    console.error(error)
    showToast({
      message: i18n.global.t('Settings.YouTube Account Settings.Sign Out Failed', { error: errorMessage(error) }),
      icon: ERROR_TOAST_ICON
    })
  }
}

/**
 * Signs out once Odysee no longer accepts the sign-in, and tells the user.
 * @param {OdyseeAccount} account the sign-in Odysee refused
 */
async function handleEndedOdyseeSignIn(account) {
  endedSignInId = account.signInId
  // The user signed out meanwhile, so there is no news.
  if (!await editOdyseeAccount(account, () => null)) return
  const message = i18n.global.t('Settings.Odysee Account Settings.Signed out by Odysee')
  showToast({ message, icon: ERROR_TOAST_ICON })
  recordNotification({
    kind: 'odysee-signed-out',
    ...getSettingsNotificationTarget('odysee-account'),
    title: i18n.global.t('Settings.Odysee Account Settings.Signed Out'),
    body: message
  })
}

/**
 * @param {OdyseeAccount} account
 * @returns {Promise<OdyseeAccount>} the account with its next tokens
 */
async function renewSignIn(account) {
  let tokens
  try {
    tokens = await refreshOdyseeTokens(appFetch, account.refreshToken)
  } catch (error) {
    if (error instanceof OdyseeUnauthorizedError) await handleEndedOdyseeSignIn(account)
    throw error
  }
  if (!await editOdyseeAccount(account, saved => ({ ...saved, ...tokens }))) {
    // The sign-out only knew the previous tokens.
    await revokeOdyseeSignIn(appFetch, tokens.refreshToken).catch(error => console.warn(error))
    throw new AccountChangedError('Signed out of Odysee meanwhile')
  }
  return { ...account, ...tokens }
}

/**
 * Runs a request with a valid access token, and signs out when Odysee ended
 * the sign-in. Callers hold the lock of the sync, so only one window renews
 * the tokens.
 * @template T
 * @param {OdyseeAccount} account
 * @param {(accessToken: string) => Promise<T>} request
 * @returns {Promise<T>}
 */
export async function withOdyseeAccessToken(account, request) {
  // Another window can have renewed the tokens or signed out. The edit reads
  // what it saved, after a sign-in that this window still saves.
  let current = await editOdyseeAccount(account, saved => saved)
  if (!current) throw new AccountChangedError('Signed out of Odysee meanwhile')
  if (current.expiresAt - TOKEN_EXPIRY_MARGIN_MS < Date.now()) current = await renewSignIn(current)
  try {
    return await request(current.accessToken)
  } catch (error) {
    if (!(error instanceof OdyseeUnauthorizedError)) throw error
    // Refused before it expired, such as after a change of the device's clock
    current = await renewSignIn(current)
    return await request(current.accessToken)
  }
}
