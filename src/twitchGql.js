// @ts-check
import { readLimitedText, readPlatformResponse } from './platforms/request.js'
import { withRequestTimeout } from './sharedUtils.js'

/**
 * Twitch's GraphQL API, which its website and apps use, and which the main
 * process and the renderer ask the same way.
 */

/** The client of Twitch's website, which reads what signed-out viewers can see */
export const TWITCH_WEB_CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko'
/**
 * Twitch's TV app, the client whose sign-in works with a code entered on
 * another device. Its tokens work with Twitch's GraphQL API, chat, and Helix.
 */
export const TWITCH_TV_CLIENT_ID = 'ue6666qo983tsx6so1t0vnawi233wa'
export const TWITCH_GQL_URL = 'https://gql.twitch.tv/gql'
export const TWITCH_GQL_TIMEOUT_MS = 15_000

/**
 * @typedef {(url: string, options: RequestInit) => Promise<Response>} Fetcher
 * @typedef {object} TwitchGqlRequest
 * @property {Fetcher} fetcher
 * @property {string} [query]
 * @property {{ operationName: string, sha256Hash: string }} [persisted] a query that Twitch's
 *   website registered, which Twitch knows by its hash, instead of `query`
 * @property {Record<string, unknown>} [variables]
 * @property {string} [clientId]
 * @property {string | null} [token] an access token of the client, to ask as its account
 * @property {AbortSignal} [signal]
 * @property {number} [timeoutMs] after which the request gives up, also with `signal`
 * @property {boolean} [retryAnonymousOn401] asks again as a signed-out viewer when Twitch
 *   refuses the token, instead of throwing `TwitchUnauthorizedError`
 * @property {number} [maxBytes] the largest response it reads
 */

/** The sign-in ended, for example because the user disconnected the app on Twitch. */
export class TwitchUnauthorizedError extends Error {
  constructor() {
    super('The Twitch sign-in is no longer valid')
    this.name = 'TwitchUnauthorizedError'
  }
}

/**
 * Sends a query to Twitch's GraphQL API.
 * @param {TwitchGqlRequest} request
 * @returns {Promise<any>} the response, which can hold errors besides data
 * @throws {TwitchUnauthorizedError} when Twitch refuses the token, unless `retryAnonymousOn401`
 */
export async function twitchGql(request) {
  const {
    fetcher, query, persisted, variables = {}, clientId = TWITCH_WEB_CLIENT_ID, token = null, signal,
    timeoutMs = TWITCH_GQL_TIMEOUT_MS, retryAnonymousOn401 = false, maxBytes
  } = request
  // Twitch's website sends its registered queries in batches, here of one
  const body = persisted
    ? [{ operationName: persisted.operationName, variables, extensions: { persistedQuery: { version: 1, sha256Hash: persisted.sha256Hash } } }]
    : { query, variables }
  const response = await fetcher(TWITCH_GQL_URL, {
    method: 'POST',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: {
      'Client-ID': clientId,
      ...(token ? { Authorization: `OAuth ${token}` } : {}),
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body),
    signal: withRequestTimeout(signal, timeoutMs)
  })
  if (response.status === 401 && token) {
    await discardBody(response)
    // A sign-in that ended still shows what everyone may see
    if (retryAnonymousOn401) return await twitchGql({ ...request, token: null })
    throw new TwitchUnauthorizedError()
  }
  const result = maxBytes === undefined
    ? await readPlatformResponse(response, 'Twitch', { nullOn404: false })
    : await readLimitedJson(response, maxBytes)
  return persisted ? result[0] : result
}

/**
 * Frees a response that won't be read. A body that already failed can't
 * replace the HTTP outcome.
 * @param {Response} response
 */
async function discardBody(response) {
  try {
    await response.body?.cancel()
  } catch { }
}

/**
 * @param {Response} response
 * @param {number} maxBytes
 */
async function readLimitedJson(response, maxBytes) {
  if (!response.ok) {
    await discardBody(response)
    throw new Error(`Twitch returned HTTP ${response.status}`)
  }
  const result = JSON.parse(await readLimitedText(response, maxBytes))
  if (!result || typeof result !== 'object') throw new Error('Twitch returned no data')
  return result
}

/**
 * The data of a query, which must have some. Fields such as clips fail on
 * their own, with the rest of the data intact.
 * @param {TwitchGqlRequest} request
 * @returns {Promise<any>}
 */
export async function twitchGqlData(request) {
  const data = (await twitchGql(request)).data
  if (!data || typeof data !== 'object') throw new Error('Twitch returned no data')
  return data
}

const CHAT_REPLAY_QUERY = { operationName: 'VideoCommentsByOffsetOrCursor', sha256Hash: 'b70a3591ff0f4e0313d126c6a1502d79a1c02baebb288227c582044aa76adf6a' }
const MAX_CHAT_REPLAY_BYTES = 1_000_000
const CHAT_REPLAY_TIMEOUT_MS = 30_000

/**
 * A page of a video's chat replay.
 * @param {Fetcher} fetcher
 * @param {string} videoId
 * @param {string | number} position the cursor of the page, or the second of the video it starts at
 * @param {AbortSignal} [signal]
 */
export function fetchTwitchChatReplayPage(fetcher, videoId, position, signal) {
  return twitchGql({
    fetcher,
    persisted: CHAT_REPLAY_QUERY,
    variables: { videoID: videoId, [typeof position === 'string' ? 'cursor' : 'contentOffsetSeconds']: position },
    signal,
    timeoutMs: CHAT_REPLAY_TIMEOUT_MS,
    maxBytes: MAX_CHAT_REPLAY_BYTES
  })
}
