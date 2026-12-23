// @ts-check
/**
 * Sync server error types and the predicates that classify them.
 *
 * Kept in its own module so the classification logic can be unit tested; the
 * main sync-server helper pulls in bundler-resolved imports that a plain Node
 * test runner cannot load.
 */

export class SyncServerError extends Error {
  /**
   * @param {string} message
   * @param {number | null} [status]
   * @param {number | null} [retryAfterMs] How long a busy server asked to wait
   */
  constructor(message, status = null, retryAfterMs = null) {
    super(message)
    this.name = 'SyncServerError'
    this.status = status
    this.retryAfterMs = retryAfterMs
  }
}

/**
 * The delay a 503 or 429 reply asks for in its Retry-After header, or null.
 * The sync server sends it only when it rolled back a request because SQLite
 * was busy, so retrying cannot apply the request twice. Proxies answer gateway
 * errors without it, after the server may have applied part of the request.
 * @param {number} status
 * @param {string | null} retryAfter
 * @param {number} [now]
 * @returns {number | null}
 */
export function serverBusyRetryAfterMs(status, retryAfter, now = Date.now()) {
  if ((status !== 503 && status !== 429) || !retryAfter?.trim()) return null
  const value = retryAfter.trim()
  if (/^\d+$/.test(value)) return Number(value) * 1000
  const date = Date.parse(value)
  return Number.isNaN(date) ? null : Math.max(0, date - now)
}

/**
 * Whether a busy server rejected the request and asked to be retried later.
 * @param {unknown} error
 */
export function isServerBusyError(error) {
  return error instanceof SyncServerError && error.retryAfterMs != null
}

export const SYNC_SERVER_RESTORED_DEVICE_MESSAGE =
  'Sync was signed out because this app data was restored from a backup or another device.'

export const SYNC_SERVER_UPDATE_REQUIRED_MESSAGE =
  'This server must be updated to support encrypted live sync.'

export const SYNC_SERVER_SESSION_EXPIRED_MESSAGE =
  'Sync server session expired. Sign in again to resume syncing.'

export const SYNC_DATA_NEWER_VERSION_MESSAGE =
  'Sync data was saved by a newer OpenTubeX version. Update OpenTubeX to sync.'
export const SYNC_DATA_UNSUPPORTED_MESSAGE = 'Unsupported or invalid encrypted sync data'
export const SYNC_PRIVACY_PASSPHRASE_INCORRECT_MESSAGE = 'Incorrect privacy passphrase or corrupted sync data'
export const SYNC_SIGN_IN_SAVE_FAILED_MESSAGE =
  'Could not save the sign-in on this device. Try signing in again.'
export const SYNC_SAVED_PRIVACY_KEY_REJECTED_MESSAGE =
  "This device's saved privacy key no longer unlocks the synced data. Enter your privacy passphrase."
export const SYNC_PRIVACY_PASSPHRASE_TOO_SHORT_MESSAGE = 'The privacy passphrase must be at least 12 characters'
export const SYNC_PRIVACY_PASSPHRASE_MATCHES_PASSWORD_MESSAGE =
  'The privacy passphrase must be different from the account password'
export const SYNC_RECOVERY_PHRASE_TYPO_MESSAGE =
  'This looks like a recovery phrase with a typo. Check each word and its order.'
export const SYNC_SERVER_TIMEOUT_MESSAGE = 'Sync server request timed out'
export const SYNC_SUBSCRIPTIONS_CHANGED_MESSAGE = 'Subscriptions changed during sync. Try again.'
export const SYNC_SUBSCRIPTION_SETTINGS_CHANGED_MESSAGE = 'Subscription settings changed during sync. Try again.'
export const SYNC_PROFILES_CHANGED_MESSAGE = 'Profiles changed during sync. Try again.'
export const SYNC_PLAYLIST_CHANGED_MESSAGE = 'Playlist changed during sync. Try again.'
export const SYNC_HISTORY_CHANGED_MESSAGE = 'Watch history changed during sync. Try again.'

/** @typedef {(key: string, named?: Record<string, unknown>) => string} Translate */

/** @type {Map<string, (t: Translate) => string>} */
const LOCALIZED_MESSAGES = new Map([
  [SYNC_SERVER_UPDATE_REQUIRED_MESSAGE, t => t('Settings.Sync Settings.Server Update Required')],
  [SYNC_SERVER_RESTORED_DEVICE_MESSAGE, t => t('Settings.Sync Settings.Signed Out After Restore')],
  [SYNC_SERVER_SESSION_EXPIRED_MESSAGE, t => t('Settings.Sync Settings.Session Expired')],
  [SYNC_DATA_NEWER_VERSION_MESSAGE, t => t('Settings.Sync Settings.Newer Sync Data')],
  [SYNC_DATA_UNSUPPORTED_MESSAGE, t => t('Settings.Sync Settings.Unsupported Sync Data')],
  [SYNC_PRIVACY_PASSPHRASE_INCORRECT_MESSAGE, t => t('Settings.Sync Settings.Incorrect Privacy Passphrase')],
  [SYNC_SAVED_PRIVACY_KEY_REJECTED_MESSAGE, t => t('Settings.Sync Settings.Saved Privacy Key Rejected')],
  [SYNC_SIGN_IN_SAVE_FAILED_MESSAGE, t => t('Settings.Sync Settings.Sign In Save Failed')],
  [SYNC_PRIVACY_PASSPHRASE_TOO_SHORT_MESSAGE, t => t('Settings.Sync Settings.Privacy Passphrase Too Short')],
  [SYNC_PRIVACY_PASSPHRASE_MATCHES_PASSWORD_MESSAGE, t => t('Settings.Sync Settings.Privacy Passphrase Matches Password')],
  [SYNC_RECOVERY_PHRASE_TYPO_MESSAGE, t => t('Settings.Sync Settings.Recovery Phrase Typo')],
  [SYNC_SERVER_TIMEOUT_MESSAGE, t => t('Settings.Sync Settings.Server Timed Out')],
  [SYNC_SUBSCRIPTIONS_CHANGED_MESSAGE, t => t('Settings.Sync Settings.Changed During Sync.Subscriptions')],
  [SYNC_SUBSCRIPTION_SETTINGS_CHANGED_MESSAGE, t => t('Settings.Sync Settings.Changed During Sync.Subscription Settings')],
  [SYNC_PROFILES_CHANGED_MESSAGE, t => t('Settings.Sync Settings.Changed During Sync.Profiles')],
  [SYNC_PLAYLIST_CHANGED_MESSAGE, t => t('Settings.Sync Settings.Changed During Sync.Playlist')],
  [SYNC_HISTORY_CHANGED_MESSAGE, t => t('Settings.Sync Settings.Changed During Sync.Watch History')],
])

const SERVER_TEMPORARILY_UNAVAILABLE = /^Sync server is temporarily unavailable \(HTTP (\d+)\)\. Sync will try again later\.$/

/**
 * Translates the sync errors that have a locale string and returns other messages unchanged.
 * @param {string} message
 * @param {Translate} t
 */
export function localizeSyncErrorMessage(message, t) {
  const status = SERVER_TEMPORARILY_UNAVAILABLE.exec(message)?.[1]
  if (status) return t('Settings.Sync Settings.Server Temporarily Unavailable', { status })
  return LOCALIZED_MESSAGES.get(message)?.(t) ?? message
}

export class SyncServerUnsupportedError extends Error {
  constructor() {
    super(SYNC_SERVER_UPDATE_REQUIRED_MESSAGE)
    this.name = 'SyncServerUnsupportedError'
  }
}

export class SyncServerCancelledError extends Error {
  constructor() {
    super('Sync cancelled')
    this.name = 'SyncServerCancelledError'
  }
}

export class SyncServerTabRevocationPendingError extends Error {}

/**
 * Whether the server may have saved an upload that failed with `error`: the
 * request was cancelled or its response was lost, or a proxy or the server
 * failed while handling it.
 * @param {unknown} error
 */
export function isUnknownWriteOutcome(error) {
  if (error instanceof SyncServerCancelledError) return true
  const status = /** @type {{ status?: unknown }} */ (error)?.status
  return typeof status !== 'number' || status >= 500
}

export class SyncServerDataLossError extends Error {
  /**
   * @param {object} details
   * @param {string} details.collection
   * @param {string | null} [details.scope] The playlist or profile ID of a nested list
   * @param {string | null} [details.scopeName]
   * @param {number} details.deleted
   * @param {number} details.previous
   * @param {{ id: string, name: string }[]} details.items
   */
  constructor({ collection, scope = null, scopeName = null, deleted, previous, items }) {
    super(
      `Sync stopped because it would delete ${deleted} of ${previous} previously synced ${scopeName ?? collection} items`
    )
    this.name = 'SyncServerDataLossError'
    this.collection = collection
    this.scope = scope
    this.scopeName = scopeName
    this.deleted = deleted
    this.previous = previous
    this.items = items
  }

  /** The details the review prompt needs, without the error itself. */
  get details() {
    const { collection, scope, scopeName, deleted, previous, items } = this
    return { collection, scope, scopeName, deleted, previous, items }
  }
}

/**
 * The message for a failed sync server response. The server answers with
 * short plain text, but proxies in front of it, such as Cloudflare, answer
 * gateway errors with whole HTML or JSON pages.
 * @param {number} status
 * @param {string} body
 */
export function syncServerResponseErrorMessage(status, body) {
  const text = body.trim()
  if (text && text.length <= 300 && !/^[<{[]/.test(text)) return text
  return status >= 500
    ? `Sync server is temporarily unavailable (HTTP ${status}). Sync will try again later.`
    : `Sync server returned HTTP ${status}`
}

/**
 * Whether the server answered that the token's account no longer exists.
 * @param {unknown} error
 */
export function isAccountDeletedError(error) {
  return error instanceof SyncServerError && error.status === 404 &&
    error.message === "account doesn't exist"
}

/**
 * Whether an error means the stored token is no longer accepted.
 *
 * Only 401 qualifies, and the 404 servers answer when the token's account was
 * deleted. The server answers 403 for wrong credentials and for resources owned
 * by someone else, and 404 for plenty of ordinary misses, so treating those as
 * an expired session would sign people out for unrelated reasons.
 * @param {unknown} error
 */
export function isSessionExpiredError(error) {
  return (error instanceof SyncServerError && error.status === 401) || isAccountDeletedError(error)
}

/**
 * The account whose sign-in the server ended, whose baseline and privacy key
 * this device kept. The saved URL and username can change before signing in
 * again, so expiry records the account itself.
 * @param {{ syncServerToken: string, syncServerExpiredSession: string }} settings
 * @returns {{ serverUrl: string, username: string } | null}
 */
export function expiredSyncSession(settings) {
  if (settings.syncServerToken !== '' || !settings.syncServerExpiredSession) return null
  try {
    const [serverUrl, username] = JSON.parse(settings.syncServerExpiredSession)
    return typeof serverUrl === 'string' && typeof username === 'string' && username !== ''
      ? { serverUrl, username }
      : null
  } catch {
    return null
  }
}

/** The settings that tell an unfinished disconnect, see `isUnfinishedSyncDisconnect` */
export const UNFINISHED_DISCONNECT_SETTINGS = /** @type {const} */ ([
  'syncServerToken', 'syncServerUsername', 'syncServerPrivacyMode', 'syncServerPrivacyKey', 'syncServerPrivacySalt',
])

/**
 * Whether a disconnect stopped halfway, such as when the app quit. It clears
 * the token, then the username, then the rest, and an expired session keeps
 * the username, so privacy settings left without either mean it did not finish.
 * @param {{ syncServerToken?: string, syncServerUsername?: string, syncServerPrivacyMode?: string, syncServerPrivacyKey?: string, syncServerPrivacySalt?: string }} settings
 */
export function isUnfinishedSyncDisconnect({ syncServerToken, syncServerUsername, syncServerPrivacyMode = 'unknown', syncServerPrivacyKey, syncServerPrivacySalt }) {
  return !syncServerToken && !syncServerUsername &&
    (syncServerPrivacyMode !== 'unknown' || Boolean(syncServerPrivacyKey) || Boolean(syncServerPrivacySalt))
}

/**
 * Whether authentication is recovering the same expired sync session.
 * @param {object} session
 * @param {boolean} session.expired
 * @param {string} session.savedServerUrl
 * @param {string} session.savedUsername
 * @param {string} session.serverUrl
 * @param {string} session.username
 */
export function isExpiredSessionReauthentication({
  expired,
  savedServerUrl,
  savedUsername,
  serverUrl,
  username,
}) {
  return expired &&
    serverUrl === savedServerUrl &&
    username === savedUsername
}
