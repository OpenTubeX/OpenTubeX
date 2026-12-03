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

export const SYNC_DATA_NEWER_VERSION_MESSAGE =
  'Sync data was saved by a newer OpenTubeX version. Update OpenTubeX to sync.'

/** @type {Map<string, (t: (key: string) => string) => string>} */
const LOCALIZED_MESSAGES = new Map([
  [SYNC_SERVER_UPDATE_REQUIRED_MESSAGE, t => t('Settings.Sync Settings.Server Update Required')],
  [SYNC_SERVER_RESTORED_DEVICE_MESSAGE, t => t('Settings.Sync Settings.Signed Out After Restore')],
  [SYNC_DATA_NEWER_VERSION_MESSAGE, t => t('Settings.Sync Settings.Newer Sync Data')],
])

/**
 * Translates the sync errors that have a locale string and returns other messages unchanged.
 * @param {string} message
 * @param {(key: string) => string} t
 */
export function localizeSyncErrorMessage(message, t) {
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

export const SYNC_SERVER_SESSION_EXPIRED_MESSAGE =
  'Sync server session expired. Sign in again to resume syncing.'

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
