// @ts-check
import { DeviceSignInError } from './deviceSignIn.js'
import { platformFetch, platformRequest } from './platforms/request.js'
import { text } from './platforms/normalize.js'

/**
 * The client of Odysee's TV app, the only one that signs in with a code and
 * needs no secret.
 */
const CLIENT_ID = 'odysee-roku'
const SSO_URL = 'https://sso.odysee.com/auth/realms/Users/protocol/openid-connect'
const API_URL = 'https://api.na-backend.odysee.com/api/v1/proxy'

/** The proxy's codes for missing and unknown sign-ins. It also reports them as general errors. */
const AUTH_ERROR_CODES = [-32084, -32085]
const CHANNEL_URI_PATTERN = /^lbry:\/\/@[^/]+[#:]([0-9a-f]{40})$/i

/**
 * @typedef {import('./platforms/types.js').PlatformFetch} PlatformFetch
 * @typedef {{ accessToken: string, refreshToken: string, expiresAt: number }} OdyseeTokens
 * `expiresAt` is when the access token expires. The refresh token gets the next
 * one, until it was not used for 30 days.
 * @typedef {{ userCode: string, signInUrl: string, verificationUrl: string, deviceCode: string, interval: number, expiresAt: number }} OdyseeSignInCode
 */

/** Odysee no longer accepts the sign-in. */
export class OdyseeUnauthorizedError extends Error {
  constructor() {
    super('Odysee did not accept the sign-in')
    this.name = 'OdyseeUnauthorizedError'
  }
}

/**
 * @param {PlatformFetch} fetch
 * @param {string} path
 * @param {Record<string, string>} form
 * @param {AbortSignal} [signal]
 */
function postForm(fetch, path, form, signal) {
  return platformFetch(fetch, `${SSO_URL}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...form }).toString()
  }, signal)
}

/**
 * @param {any} data
 * @returns {OdyseeTokens | null}
 */
function parseTokens(data) {
  if (typeof data?.access_token !== 'string' || typeof data.refresh_token !== 'string') return null
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + (Number(data.expires_in) || 0) * 1000
  }
}

/**
 * Starts a sign-in. The user approves the code on Odysee's activation page.
 * @param {PlatformFetch} fetch
 * @returns {Promise<OdyseeSignInCode>}
 */
export async function requestOdyseeSignInCode(fetch) {
  const response = await postForm(fetch, 'auth/device', {})
  const data = await response.json().catch(() => null)
  if (!response.ok || typeof data?.device_code !== 'string' || typeof data.user_code !== 'string') {
    throw new Error(`Odysee returned HTTP ${response.status}`)
  }
  return {
    userCode: data.user_code,
    signInUrl: `https://sso.odysee.com/auth/realms/Users/device?user_code=${encodeURIComponent(data.user_code)}`,
    // Leads to the same page, and is shorter to type on another device
    verificationUrl: 'activate.odysee.com',
    deviceCode: data.device_code,
    interval: Number(data.interval) || 5,
    expiresAt: Date.now() + (Number(data.expires_in) || 600) * 1000
  }
}

/**
 * Asks once whether the user approved the sign-in.
 * @param {PlatformFetch} fetch
 * @param {string} deviceCode
 * @param {AbortSignal} [signal]
 * @returns {Promise<OdyseeTokens | 'pending' | 'slow_down'>} pending also while
 * Odysee cannot be reached, as the connection can drop while the user approves
 * @throws {DeviceSignInError} when the user denied it or the code expired
 */
export async function pollOdyseeSignIn(fetch, deviceCode, signal) {
  let response
  try {
    response = await postForm(fetch, 'token', {
      device_code: deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
    }, signal)
  } catch (error) {
    if (signal?.aborted) throw error
    return 'pending'
  }
  if (response.status >= 500) return 'pending'
  if (response.status === 429) return 'slow_down'
  const data = await response.json().catch(() => null)
  const tokens = response.ok ? parseTokens(data) : null
  if (tokens) return tokens
  switch (data?.error) {
    case 'authorization_pending': return 'pending'
    case 'slow_down': return 'slow_down'
    case 'access_denied': throw new DeviceSignInError('denied')
    case 'expired_token':
    case 'invalid_grant': throw new DeviceSignInError('expired')
  }
  throw new Error(`Odysee returned HTTP ${response.status}`)
}

/**
 * Gets the next access token, which also keeps the sign-in from expiring.
 * @param {PlatformFetch} fetch
 * @param {string} refreshToken
 * @returns {Promise<OdyseeTokens>}
 * @throws {OdyseeUnauthorizedError} once the sign-in ended
 */
export async function refreshOdyseeTokens(fetch, refreshToken) {
  const response = await postForm(fetch, 'token', { grant_type: 'refresh_token', refresh_token: refreshToken })
  const data = await response.json().catch(() => null)
  if (data?.error === 'invalid_grant') throw new OdyseeUnauthorizedError()
  const tokens = response.ok ? parseTokens(data) : null
  if (!tokens) throw new Error(`Odysee returned HTTP ${response.status}`)
  return tokens
}

/**
 * Ends the sign-in at Odysee.
 * @param {PlatformFetch} fetch
 * @param {string} refreshToken
 */
export async function revokeOdyseeSignIn(fetch, refreshToken) {
  const response = await postForm(fetch, 'revoke', { token: refreshToken, token_type_hint: 'refresh_token' })
  if (!response.ok) throw new Error(`Odysee returned HTTP ${response.status}`)
}

/**
 * The email address that names the account, as Odysee accounts need no channel.
 * @param {PlatformFetch} fetch
 * @param {string} accessToken
 * @param {AbortSignal} [signal]
 * @returns {Promise<string>}
 */
export async function fetchOdyseeAccountEmail(fetch, accessToken, signal) {
  const user = await platformRequest(fetch, `${SSO_URL}/userinfo`, {
    platform: 'Odysee',
    init: { headers: { Authorization: `Bearer ${accessToken}` } },
    signal,
    nullOn404: false
  })
  const email = text(user.email) || text(user.preferred_username)
  if (!email) throw new Error('Odysee returned no user')
  return email
}

/**
 * The claim IDs of the channels the account follows. Odysee keeps them in the
 * preferences that its apps share, twice: with and without the notification
 * choice of each channel.
 * @param {PlatformFetch} fetch
 * @param {string} accessToken
 * @returns {Promise<string[]>}
 * @throws {OdyseeUnauthorizedError} when the access token is no longer valid
 */
export async function fetchOdyseeFollowedChannelIds(fetch, accessToken) {
  const { error, result } = await platformRequest(fetch, `${API_URL}?m=preference_get`, {
    platform: 'Odysee',
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'preference_get', params: { key: 'shared' } })
    },
    nullOn404: false
  })
  if (error) {
    const message = text(error.message)
    if (AUTH_ERROR_CODES.includes(error.code) || /authenticat/i.test(message)) throw new OdyseeUnauthorizedError()
    throw new Error(`Odysee returned an error: ${message || 'unknown'}`)
  }
  if (!result || typeof result !== 'object') throw new Error('Odysee returned no result')
  // Accounts that never saved a preference have none
  const { following, subscriptions } = result.shared?.value ?? {}
  const uris = [
    ...(Array.isArray(following) ? following.map(follow => follow?.uri) : []),
    ...(Array.isArray(subscriptions) ? subscriptions : [])
  ]
  return [...new Set(uris.flatMap(uri => CHANNEL_URI_PATTERN.exec(uri)?.[1].toLowerCase() ?? []))]
}
