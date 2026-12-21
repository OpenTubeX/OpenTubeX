import { ClientType, Innertube } from 'youtubei.js'

import store from '../../store/index'
import i18n from '../../i18n/index'
import { ERROR_TOAST_ICON, showToast } from '../utils'
import { getSettingsNotificationTarget, recordNotification, removeOverNotifications } from '../notificationHistory'
import { getLocalContentLanguage, getLocalSignatureTimestamp, localApiFetch, parseLockupView } from './local'
import { parseInRequestLanguage } from '../youtube-text'
import { YOUTUBE_USER_AGENT_HEADER, YOUTUBE_USER_AGENTS } from '../../../youTubeUserAgent.js'
import { getSelectedYouTubeProfile, isSignedInToYouTube } from '../youtube-account-state.js'
import { DBAccountRatingHandlers } from '../../../datastores/handlers/index'
import {
  commentActionParams,
  createCommentParams,
  createReplyParams,
  isCommentActionSuccessful,
  parseAccountProfiles,
  updateCommentParams,
  parseChannelPostRatings,
  parseCommentRatingsPage,
  parseCreatedComment,
  parseHomeFeed,
  parseOwnedPlaylistIds,
  parsePlaylistLibrary,
  parsePlaylistPage,
  parseSearchPage,
  parseSubscribedChannels,
  parseVideoRating,
  parseWatchHistoryPage,
  parseWatchHistoryUrl,
  pollVoteParams,
  postRatingParams
} from './youtube-account-parsers.js'
import { sleep } from '../../../sharedUtils.js'

// The account signs in like a YouTube TV app does: the user approves a code
// on Google's device page, and the app polls for the tokens. Those tokens only
// work with the TV client, so every signed-in request uses it.

const TOKEN_URL = 'https://www.youtube.com/o/oauth2/token'
const REVOKE_URL = 'https://www.youtube.com/o/oauth2/revoke'
const TV_PAGE_URL = 'https://www.youtube.com/tv'
// YouTube's TV activation page, unlike Google's device page, lets the user
// pick a brand account's channel too, and it can fill in the code.
const ACTIVATION_URL = 'https://www.youtube.com/tv/activate'
const SHORT_ACTIVATION_URL = 'https://yt.be/activate'
// Refresh a minute early, so a token cannot expire on its way.
const TOKEN_EXPIRY_MARGIN_MS = 60_000

// The signed-in TV player only answers playable to a Samsung TV.
const TIZEN_CLIENT = Object.freeze({
  clientName: 'TVHTML5',
  clientVersion: '5.20260707',
  deviceMake: 'Samsung',
  deviceModel: 'SmartTV',
  osName: 'Tizen',
  osVersion: '2.4.0'
})

// The TV client may not create or delete playlists, but the TV's embedded
// player may, with the same sign-in.
const PLAYLIST_WRITE_CLIENT = Object.freeze({
  clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER',
  clientVersion: '2.0'
})

/**
 * @typedef {object} YouTubeAccountCredentials
 * @property {string} access_token
 * @property {string} refresh_token
 * @property {string} expiry_date
 * @property {{ client_id: string, client_secret: string }} client the TV app's OAuth client
 *
 * @typedef {object} YouTubeAccount
 * @property {YouTubeAccountCredentials} credentials
 * @property {import('./youtube-account-parsers.js').YouTubeProfile[]} profiles the channels the account can use
 * @property {string | null} pageId the channel in use; null for the Google account's own
 * @property {string | null} channelId the ID of the channel in use
 * @property {string} signInId new with each sign-in, so data synced from it can be told apart
 *
 * @typedef {object} YouTubeSignInCode
 * @property {string} userCode
 * @property {string} signInUrl opens the activation page with the code filled in
 * @property {string} verificationUrl where to enter the code on another device
 * @property {number} expiresAt
 * @property {string} deviceCode
 * @property {number} interval
 * @property {{ client_id: string, client_secret: string }} client
 */

export class YouTubeSignInError extends Error {
  /** @param {'denied' | 'expired'} reason */
  constructor(reason) {
    super(`YouTube sign-in ${reason}`)
    this.name = 'YouTubeSignInError'
    this.reason = reason
  }
}

/**
 * @param {RequestInit | undefined} init
 * @param {keyof typeof YOUTUBE_USER_AGENTS} client
 * @returns {RequestInit}
 */
function withUserAgent(init, client) {
  const headers = new Headers(init?.headers)
  if (process.env.IS_ELECTRON) {
    headers.set(YOUTUBE_USER_AGENT_HEADER, client)
  } else {
    headers.set('User-Agent', YOUTUBE_USER_AGENTS[client])
  }
  return { ...init, headers }
}

/**
 * @typedef {object} AccountRequestOptions
 * @property {keyof typeof YOUTUBE_USER_AGENTS} [userAgent] the user agent for InnerTube requests
 * @property {string | null} [pageId] acts as this brand account's channel
 */

/**
 * @param {RequestInit | undefined} init
 * @param {string} pageId
 * @returns {RequestInit}
 */
function withPageId(init, pageId) {
  const headers = new Headers(init?.headers)
  headers.set('X-Goog-PageId', pageId)
  return { ...init, headers }
}

/**
 * @param {AccountRequestOptions} options
 * @returns {import('youtubei.js').FetchFunction}
 */
function createAccountFetch({ userAgent, pageId }) {
  return (input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    // youtube.com/tv only links the script with the OAuth client to TVs.
    if (url === TV_PAGE_URL) return localApiFetch(input, withUserAgent(init, 'tv'))
    if (!url.startsWith('https://www.youtube.com/youtubei/')) return localApiFetch(input, init)

    let requestInit = init
    if (userAgent) requestInit = withUserAgent(requestInit, userAgent)
    if (pageId) requestInit = withPageId(requestInit, pageId)
    return localApiFetch(input, requestInit)
  }
}

/**
 * @param {YouTubeAccountCredentials} [credentials] signs the session in
 * @param {AccountRequestOptions} [options]
 */
async function createAccountInnertube(credentials, options = {}) {
  const innertube = await Innertube.create({
    // Like the anonymous sessions, start a new one each time.
    enable_session_cache: false,
    generate_session_locally: true,
    retrieve_innertube_config: false,
    // Account requests never decipher streams.
    retrieve_player: false,
    client_type: ClientType.TV,
    lang: getLocalContentLanguage(),
    fetch: createAccountFetch(options)
  })

  if (credentials) {
    innertube.session.on('update-credentials', ({ credentials }) => saveCredentials(credentials))
    // youtubei.js keeps and updates the object it signs in with.
    await innertube.session.signIn({ ...credentials })
  }

  return innertube
}

/**
 * Reads a page in the language the session requested it in, which the settings may have changed since
 * @template T
 * @param {Innertube} innertube
 * @param {object} payload
 * @param {(data: any) => T} parse
 * @returns {Promise<T>}
 */
async function browse(innertube, payload, parse) {
  const { data } = await innertube.actions.execute('/browse', payload)
  return parseInRequestLanguage(innertube, () => parse(data))
}

// Signing out saves the setting asynchronously. Until then, the old account
// must not be used or saved again by a refresh that finishes meanwhile.
const signedOutRefreshTokens = new Set()

/**
 * The account in use, unless it is signing out.
 * @returns {YouTubeAccount | null}
 */
function getAccount() {
  if (!isSignedInToYouTube(store.getters)) return null
  const account = store.getters.getYouTubeAccount
  return signedOutRefreshTokens.has(account.credentials.refresh_token) ? null : account
}

export { getAccount as getCurrentYouTubeAccount }

/** @param {YouTubeAccountCredentials} credentials */
async function saveCredentials(credentials) {
  const account = getAccount()
  // A refresh that finishes after signing out must not sign back in.
  if (account?.credentials.refresh_token !== credentials.refresh_token) return

  await store.dispatch('updateYouTubeAccount', {
    ...account,
    credentials: {
      access_token: credentials.access_token,
      refresh_token: credentials.refresh_token,
      expiry_date: credentials.expiry_date,
      client: account.credentials.client
    }
  })
}

/**
 * @param {unknown} expiresIn seconds
 * @returns {string}
 */
function expiryDate(expiresIn) {
  const seconds = typeof expiresIn === 'number' && expiresIn > 0 ? expiresIn : 3600
  return new Date(Date.now() + seconds * 1000).toISOString()
}

/** @type {{ refreshToken: string, promise: Promise<YouTubeAccountCredentials> } | null} */
let pendingRefresh = null

/** @param {YouTubeAccountCredentials} credentials */
async function refreshCredentials(credentials) {
  const response = await localApiFetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: credentials.client.client_id,
      client_secret: credentials.client.client_secret,
      refresh_token: credentials.refresh_token,
      grant_type: 'refresh_token'
    })
  })
  const data = await response.json().catch(() => ({}))

  // The user removed the app from their Google account or changed the password.
  if (data.error === 'invalid_grant' || response.status === 401) {
    const account = getAccount()
    if (account?.credentials.refresh_token === credentials.refresh_token) {
      await store.dispatch('updateYouTubeAccount', null)
      await deleteAccountRatings(account.signInId)
      const message = i18n.global.t('Settings.YouTube Account Settings.Signed out by YouTube')
      showToast({ message, icon: ERROR_TOAST_ICON })
      recordNotification({
        kind: 'youtube-signed-out',
        ...getSettingsNotificationTarget('youtube-account'),
        title: i18n.global.t('Settings.YouTube Account Settings.Signed Out'),
        body: message
      })
    }
    throw new Error('The YouTube account sign-in is no longer valid')
  }

  if (!response.ok || typeof data.access_token !== 'string') {
    throw new Error(`Failed to refresh the YouTube account sign-in: ${response.status}`)
  }

  const refreshed = {
    ...credentials,
    access_token: data.access_token,
    expiry_date: expiryDate(data.expires_in)
  }
  await saveCredentials(refreshed)
  return refreshed
}

/** @returns {Promise<YouTubeAccountCredentials>} */
async function getCredentials() {
  const account = getAccount()
  if (!account) throw new Error('Not signed in to a YouTube account')

  const { credentials } = account
  if (Date.parse(credentials.expiry_date) - TOKEN_EXPIRY_MARGIN_MS > Date.now()) {
    return credentials
  }

  // A refresh still running for an account signed out since must not be reused.
  if (pendingRefresh?.refreshToken !== credentials.refresh_token) {
    const refresh = {
      refreshToken: credentials.refresh_token,
      promise: refreshCredentials(credentials).finally(() => {
        if (pendingRefresh === refresh) pendingRefresh = null
      })
    }
    pendingRefresh = refresh
  }
  return await pendingRefresh.promise
}

/**
 * Runs the callback as the channel in use when called.
 * @template T
 * @param {(innertube: Innertube) => Promise<T>} callback
 * @param {{ userAgent?: keyof typeof YOUTUBE_USER_AGENTS, account?: YouTubeAccount | null, client?: { clientName: string, clientVersion: string } }} [options]
 *   `account` keeps the sign-in and channel that started a longer operation
 * @returns {Promise<T>}
 */
async function withAccount(callback, options = {}) {
  // Taken before waiting, so a channel switch meanwhile does not apply.
  const account = options.account === undefined ? getAccount() : options.account
  if (!account) throw new Error('Not signed in to a YouTube account')
  const credentials = await getCredentials()
  const innertube = await createAccountInnertube(credentials, { userAgent: options.userAgent, pageId: account.pageId ?? null })
  if (options.client) Object.assign(innertube.session.context.client, options.client)
  // Signed out, or into another account, while waiting. A sign-in's
  // token is never reused, so the credentials belong to it as well.
  throwIfSignedOut(account)
  return await callback(innertube)
}

/**
 * Stops work after its sign-in ended or another account signed in.
 * @param {YouTubeAccount} account the sign-in the work started with
 */
function throwIfSignedOut(account) {
  if (getAccount()?.credentials.refresh_token !== account.credentials.refresh_token) {
    throw new Error('Not signed in to the YouTube account that started this')
  }
}

/**
 * Starts a sign-in. The user enters the code at the verification URL.
 * @returns {Promise<YouTubeSignInCode>}
 */
export async function requestYouTubeSignInCode() {
  const innertube = await createAccountInnertube()
  const oauth = innertube.session.oauth
  const client = await oauth.getClientID()
  oauth.client_id = client
  const code = await oauth.getDeviceAndUserCode()

  return {
    userCode: code.user_code,
    signInUrl: `${ACTIVATION_URL}?user_code=${encodeURIComponent(code.user_code)}`,
    verificationUrl: SHORT_ACTIVATION_URL,
    expiresAt: Date.now() + code.expires_in * 1000,
    deviceCode: code.device_code,
    interval: code.interval,
    client
  }
}

/**
 * @param {YouTubeAccountCredentials} credentials
 * @returns {Promise<{ profiles: import('./youtube-account-parsers.js').YouTubeProfile[], selectedPageId: string | null }>}
 */
async function fetchProfiles(credentials) {
  // Without a page ID, the list covers all channels of the Google account.
  const innertube = await createAccountInnertube(credentials)
  const response = await innertube.actions.execute('/account/accounts_list', {
    accountReadMask: { returnOwner: true, returnBrandAccounts: true, returnPersonaAccounts: false }
  })
  const result = parseAccountProfiles(response.data)
  if (result.profiles.length === 0) throw new Error('YouTube returned no channels for the account')
  return result
}

/**
 * Only recognizing your own comments needs the channel ID.
 * @param {YouTubeAccountCredentials} credentials
 * @param {import('./youtube-account-parsers.js').YouTubeProfile | null} profile
 * @returns {Promise<string | null>}
 */
async function resolveChannelId(credentials, profile) {
  if (!profile?.handle) return null
  try {
    const innertube = await createAccountInnertube(credentials)
    const endpoint = await innertube.resolveURL(`https://www.youtube.com/${profile.handle}`)
    const browseId = endpoint?.payload?.browseId
    return typeof browseId === 'string' && browseId.startsWith('UC') ? browseId : null
  } catch (error) {
    console.warn('Could not resolve the YouTube channel', error)
    return null
  }
}

/**
 * Polls until the user approves the code, then saves the account.
 * @param {YouTubeSignInCode} code
 * @param {AbortSignal} signal stops polling when the user cancels
 */
export async function completeYouTubeSignIn(code, signal) {
  let interval = Math.max(code.interval, 1) * 1000

  while (Date.now() < code.expiresAt) {
    await sleep(interval, signal)

    let response
    try {
      response = await localApiFetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: code.client.client_id,
          client_secret: code.client.client_secret,
          code: code.deviceCode,
          grant_type: 'http://oauth.net/grant_type/device/1.0'
        }),
        signal
      })
    } catch (error) {
      if (signal.aborted) throw error
      // The connection can drop while the user approves in the browser.
      continue
    }

    const data = await response.json().catch(() => ({}))
    if (data.error === 'authorization_pending') continue
    if (data.error === 'slow_down') {
      interval += 5000
      continue
    }
    if (data.error === 'access_denied') throw new YouTubeSignInError('denied')
    if (data.error === 'expired_token') throw new YouTubeSignInError('expired')
    if (!response.ok || typeof data.refresh_token !== 'string') {
      throw new Error(`YouTube sign-in failed: ${data.error ?? response.status}`)
    }

    /** @type {YouTubeAccountCredentials} */
    const credentials = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expiry_date: expiryDate(data.expires_in),
      client: code.client
    }
    let saved = false
    try {
      const { profiles, selectedPageId } = await fetchProfiles(credentials)
      const profile = profiles.find(entry => entry.pageId === selectedPageId) ?? profiles[0]
      const channelId = await resolveChannelId(credentials, profile)
      // Each sign-in asks again before changing the account's subscriptions,
      // playlists, or history, reading its ratings, or playing with it.
      saved = !signal.aborted &&
        await store.dispatch('updateYouTubeAccountSyncSubscriptions', false) &&
        await store.dispatch('updateYouTubeAccountSyncPlaylists', false) &&
        await store.dispatch('updateYouTubeAccountWatchHistory', false) &&
        await store.dispatch('updateYouTubeAccountLoadRatings', false) &&
        await store.dispatch('updateYouTubeAccountPlayback', false) &&
        !signal.aborted &&
        await store.dispatch('updateYouTubeAccount', {
          credentials,
          profiles,
          pageId: profile.pageId,
          channelId,
          signInId: crypto.randomUUID()
        })
    } finally {
      // Cancelled, failed, or not saved, so Google can forget this sign-in too.
      if (!saved) await revokeSignIn(credentials.refresh_token)
    }
    if (!saved) {
      signal.throwIfAborted()
      throw new Error('Could not save the YouTube account on this device')
    }
    // Cancelled while the account saved, so undo the sign-in.
    if (signal.aborted && store.getters.getYouTubeAccount?.credentials?.refresh_token === credentials.refresh_token) {
      await signOutOfYouTubeAccount().catch(error => console.error(error))
    }
    signal.throwIfAborted()
    // Signed in again, so the request to do so is over.
    removeOverNotifications(entry => entry.kind === 'youtube-signed-out')
    return
  }

  throw new YouTubeSignInError('expired')
}

/**
 * Updates the channels the account can use, for example after the user
 * created one. Falls back to the account's own channel if the one in use is gone.
 */
export async function refreshYouTubeProfiles() {
  const credentials = await getCredentials()
  const { profiles } = await fetchProfiles(credentials)
  const account = getAccount()
  if (account?.credentials.refresh_token !== credentials.refresh_token) return

  // The profiles start with the Google account's own channel.
  const kept = profiles.some(profile => profile.pageId === account.pageId)
  const pageId = kept ? account.pageId : profiles[0].pageId
  const channelId = kept && account.channelId
    ? account.channelId
    : await resolveChannelId(credentials, getSelectedYouTubeProfile({ profiles, pageId }))
  const latest = getAccount()
  // Signed out, or switched channels while this was resolving.
  if (latest?.credentials.refresh_token !== credentials.refresh_token || latest.pageId !== account.pageId) return
  await store.dispatch('updateYouTubeAccount', { ...latest, profiles, pageId, channelId })
}

/**
 * Uses YouTube as another channel of the signed-in Google account.
 * @param {string | null} pageId
 * @returns {Promise<boolean>} false when signing out or another channel switch, for example in
 *   another window, finished first
 */
export async function selectYouTubeProfile(pageId) {
  const credentials = await getCredentials()
  const account = getAccount()
  const profile = account?.profiles.find(entry => entry.pageId === pageId)
  if (!account || !profile) throw new Error('The channel is not available for this account')

  const channelId = await resolveChannelId(credentials, profile)
  const latest = getAccount()
  if (latest?.credentials.refresh_token !== credentials.refresh_token || latest.pageId !== account.pageId) return false
  if (!await store.dispatch('updateYouTubeAccount', { ...latest, pageId, channelId })) {
    throw new Error('Could not save the YouTube channel on this device')
  }
  return true
}

/**
 * @param {string} refreshToken
 * @returns {Promise<boolean>} whether Google confirmed it
 */
async function revokeSignIn(refreshToken) {
  try {
    // Revoking the refresh token also ends its access tokens.
    const response = await localApiFetch(`${REVOKE_URL}?token=${encodeURIComponent(refreshToken)}`, { method: 'POST' })
    return response.ok
  } catch (error) {
    console.warn('Could not revoke the YouTube account sign-in', error)
    return false
  }
}

/**
 * The account ratings belong to the sign-in, see src/accountRatings.js. A
 * failed deletion does not stop the sign-out. What it leaves stays hidden,
 * as later sign-ins have other IDs, until the limit drops it.
 * @param {string | undefined} signInId the sign-in that ended
 */
async function deleteAccountRatings(signInId) {
  if (typeof signInId !== 'string') return
  try {
    await DBAccountRatingHandlers.deleteSignIn(signInId)
  } catch (error) {
    console.error('Could not delete the account ratings', error)
  }
}

/**
 * Signs out on this device and revokes the sign-in at Google.
 * @returns {Promise<boolean>} whether Google confirmed the revocation
 */
export async function signOutOfYouTubeAccount() {
  // Also a sign-out whose removal was not saved, so trying again works.
  if (!isSignedInToYouTube(store.getters)) return true
  const { credentials: { refresh_token: refreshToken }, signInId } = store.getters.getYouTubeAccount
  signedOutRefreshTokens.add(refreshToken)
  const removed = await store.dispatch('updateYouTubeAccount', null)
  // Deleting the ratings holds up neither the revocation nor its result.
  deleteAccountRatings(signInId)
  const revoked = await revokeSignIn(refreshToken)
  if (!removed) throw new Error('Could not remove the YouTube account from this device')
  return revoked
}

/**
 * Reads of the account's ratings need the setting, which can turn off while
 * the sign-in refreshes, right before they go out.
 */
function throwIfRatingReadsStopped() {
  if (!store.getters.getYouTubeAccountLoadRatings) throw new Error('Reading ratings from YouTube is turned off')
}

/**
 * @param {string} videoId
 * @param {YouTubeAccount} [account] reads as this sign-in and channel instead of the ones in use
 * @returns {Promise<import('./youtube-account-parsers.js').YouTubeRating | null>}
 */
export async function getYouTubeVideoRating(videoId, account) {
  return await withAccount(async innertube => {
    throwIfRatingReadsStopped()
    const response = await innertube.actions.execute('/next', { videoId })
    return parseVideoRating(response.data)
  }, { account })
}

/**
 * Reads the account's ratings of a page of a video's comments or of a
 * comment's replies. The TV client's comments lack much of what the app
 * shows, so they only add the ratings to the comments loaded without the
 * account.
 * @param {string} continuation see `createVideoCommentsContinuation`, or a page's `continuation` or `replyContinuations`
 * @param {YouTubeAccount} account
 */
export async function getYouTubeCommentRatings(continuation, account) {
  return await withAccount(async innertube => {
    throwIfRatingReadsStopped()
    const response = await innertube.actions.execute('/next', { continuation })
    return parseCommentRatingsPage(response.data)
  }, { account })
}

/**
 * Reads the account's ratings of a channel's newest posts, the only ones the
 * TV client shows, on the channel's page.
 * @param {string} channelId
 * @param {YouTubeAccount} account
 */
export async function getYouTubeChannelPostRatings(channelId, account) {
  return await withAccount(async innertube => {
    throwIfRatingReadsStopped()
    const response = await innertube.actions.execute('/browse', { browseId: channelId })
    return parseChannelPostRatings(response.data)
  }, { account })
}

/**
 * @param {string} videoId
 * @param {import('./youtube-account-parsers.js').YouTubeRating} rating
 * @param {YouTubeAccount} [account] rates as this sign-in and channel instead of the ones in use
 */
export async function rateYouTubeVideo(videoId, rating, account) {
  // removelike also removes dislikes. There is no removedislike.
  const endpoint = rating === 'LIKE' ? '/like/like' : rating === 'DISLIKE' ? '/like/dislike' : '/like/removelike'
  await withAccount(innertube => innertube.actions.execute(endpoint, { target: { videoId } }), { account })
}

/** @param {string} channelId */
export async function subscribeOnYouTube(channelId) {
  await withAccount(innertube => innertube.interact.subscribe(channelId))
}

/** @param {string} channelId */
export async function unsubscribeOnYouTube(channelId) {
  await withAccount(innertube => innertube.interact.unsubscribe(channelId))
}

/**
 * @param {YouTubeAccount} [account] the sign-in and channel that started a sync
 * @returns {Promise<{ id: string, name: string, thumbnail: string | null }[]>}
 */
export async function getYouTubeAccountSubscriptions(account) {
  return await withAccount(async innertube => {
    const response = await innertube.actions.execute('/browse', { browseId: 'FEsubscriptions' })
    return parseSubscribedChannels(response.data)
  }, { account })
}

// Any video works; the dialog only marks the playlists that already have it.
const ADD_TO_PLAYLIST_VIDEO_ID = 'jNQXAC9IVRw'

/**
 * @param {YouTubeAccount} account the sign-in and channel that started the sync
 * @returns {Promise<{ playlists: import('./youtube-account-parsers.js').YouTubePlaylistSummary[], ownedIds: Set<string> }>}
 */
export async function getYouTubeAccountPlaylists(account) {
  return await withAccount(async innertube => {
    /** @type {Map<string, import('./youtube-account-parsers.js').YouTubePlaylistSummary>} */
    const playlists = new Map()
    let page = parsePlaylistLibrary((await innertube.actions.execute('/browse', { browseId: 'FEplaylist_aggregation' })).data)
    // Further pages can repeat the first, so stop at one without new playlists.
    while (true) {
      const known = playlists.size
      for (const playlist of page.playlists) {
        if (!playlists.has(playlist.playlistId)) playlists.set(playlist.playlistId, playlist)
      }
      if (!page.continuation || playlists.size === known) break
      page = parsePlaylistLibrary((await innertube.actions.execute('/browse', { continuation: page.continuation })).data)
    }

    // Watch later and Liked videos are always there. Without them, sync would remove every playlist.
    if (playlists.size === 0) throw new Error('YouTube returned no playlists')

    const dialog = await innertube.actions.execute('/playlist/get_add_to_playlist', { videoIds: [ADD_TO_PLAYLIST_VIDEO_ID] })
    return { playlists: [...playlists.values()], ownedIds: parseOwnedPlaylistIds(dialog.data) }
  }, { account })
}

/**
 * Reads a playlist's videos from the start. `isComplete` can end it early
 * when the rest is already known.
 * @param {string} playlistId
 * @param {YouTubeAccount} account the sign-in and channel that started the sync
 * @param {(videos: import('./youtube-account-parsers.js').YouTubePlaylistVideo[]) => import('./youtube-account-parsers.js').YouTubePlaylistVideo[] | null} [isComplete]
 *   returns all videos once the ones read so far complete them, otherwise null
 * @returns {Promise<{ title: string | null, description: string | null, videos: import('./youtube-account-parsers.js').YouTubePlaylistVideo[] }>}
 */
export async function getYouTubePlaylistVideos(playlistId, account, isComplete = () => null) {
  return await withAccount(async innertube => {
    let page = await browse(innertube, { browseId: `VL${playlistId}` }, parsePlaylistPage)
    const { title, description } = page
    const videos = [...page.videos]
    while (page.continuation) {
      const completed = isComplete(videos)
      if (completed) return { title, description, videos: completed }
      page = await browse(innertube, { continuation: page.continuation }, parsePlaylistPage)
      videos.push(...page.videos)
    }
    return { title, description, videos }
  }, { account })
}

/**
 * Creates a private playlist.
 * @param {string} title
 * @param {string[]} videoIds
 * @param {YouTubeAccount} account
 * @returns {Promise<string>} the new playlist's ID
 */
export async function createYouTubePlaylist(title, videoIds, account) {
  return await withAccount(async innertube => {
    const response = await innertube.actions.execute('/playlist/create', { title, privacyStatus: 'PRIVATE', videoIds })
    const playlistId = response.data?.playlistId
    if (typeof playlistId !== 'string' || playlistId === '') throw new Error('YouTube did not create the playlist')
    return playlistId
  }, { account, client: PLAYLIST_WRITE_CLIENT })
}

/**
 * @param {string} playlistId
 * @param {YouTubeAccount} account
 */
export async function deleteYouTubePlaylist(playlistId, account) {
  await withAccount(innertube => innertube.actions.execute('/playlist/delete', { playlistId }),
    { account, client: PLAYLIST_WRITE_CLIENT })
}

/**
 * Applies `ACTION_*` edits, such as adding, removing, and moving videos, in order.
 * @param {string} playlistId
 * @param {object[]} actions
 * @param {YouTubeAccount} account
 */
export async function editYouTubePlaylist(playlistId, actions, account) {
  // Watch later only removes videos by their IDs with this client.
  await withAccount(async innertube => {
    const response = await innertube.actions.execute('/browse/edit_playlist', { playlistId, actions })
    if (response.data?.status !== 'STATUS_SUCCEEDED') {
      throw new Error(`YouTube did not change the playlist: ${response.data?.status}`)
    }
  }, { account, client: PLAYLIST_WRITE_CLIENT })
}

/**
 * @param {string | null} [continuation] from the previous page
 * @returns {Promise<{ videos: object[], continuation: string | null }>}
 */
export async function getYouTubeAccountRecommendations(continuation = null) {
  return await withAccount(async innertube => {
    return await browse(innertube, continuation ? { continuation } : { browseId: 'default' }, parseHomeFeed)
  })
}

/**
 * Searches as the account, which finds what YouTube only shows signed-in
 * users, such as age-restricted results.
 * @param {string} query
 * @param {string} params YouTube's encoded search filters
 * @param {string | null} [continuation] from the previous page
 * @param {YouTubeAccount | null} [account] continues as the sign-in and channel of the previous page
 * @returns {Promise<{ results: any[], continuation: string | null }>}
 */
export async function searchWithYouTubeAccount(query, params, continuation = null, account = undefined) {
  return await withAccount(async innertube => {
    const { data } = await innertube.actions.execute('/search', continuation ? { continuation } : { query, ...(params ? { params } : {}) })
    return parseInRequestLanguage(innertube, () => parseSearchPage(data, parseLockupView))
  }, { account })
}

/** @typedef {import('./youtube-account-parsers.js').YouTubeCommentTarget} YouTubeCommentTarget */

/**
 * @param {YouTubeCommentTarget} target
 * @param {string} text
 * @param {string} [replyToId] posts a reply to this comment or reply
 * @param {YouTubeAccount | null} [account] posts as this sign-in and channel instead of the ones in use
 */
export async function postYouTubeComment(target, text, replyToId, account) {
  return await withAccount(async innertube => {
    const response = replyToId
      ? await innertube.actions.execute('/comment/create_comment_reply', {
          createReplyParams: createReplyParams(target, replyToId),
          commentText: text
        })
      : await innertube.actions.execute('/comment/create_comment', {
          createCommentParams: createCommentParams(target),
          commentText: text
        })
    return parseCreatedComment(response.data)
  }, { account })
}

/**
 * Replaces the text of a comment or reply the account posted.
 * @param {YouTubeCommentTarget} target
 * @param {string} commentId a reply's ID is `parentId.replyId`
 * @param {string} text
 * @param {YouTubeAccount | null} [account] edits as this sign-in and channel instead of the ones in use
 */
export async function editYouTubeComment(target, commentId, text, account) {
  await withAccount(async innertube => {
    const params = updateCommentParams(target, commentId)
    const response = commentId.includes('.')
      ? await innertube.actions.execute('/comment/update_comment_reply', { updateReplyParams: params, replyText: text })
      : await innertube.actions.execute('/comment/update_comment', { updateCommentParams: params, commentText: text })
    if (response.data?.actionResult?.status !== 'STATUS_SUCCEEDED') {
      throw new Error(`YouTube did not edit the comment: ${response.data?.actionResult?.status}`)
    }
  }, { account })
}

/**
 * @param {import('./youtube-account-parsers.js').YouTubeCommentAction} action
 * @param {string} commentId
 * @param {YouTubeCommentTarget} target
 * @param {YouTubeAccount | null} [account] acts as this sign-in and channel instead of the ones in use
 */
export async function performYouTubeCommentAction(action, commentId, target, account) {
  await withAccount(async innertube => {
    const response = await innertube.actions.execute('/comment/perform_comment_action', {
      actions: [commentActionParams(action, commentId, target)]
    })
    if (!isCommentActionSuccessful(response.data, action, commentId)) {
      throw new Error(`YouTube did not ${action} the comment`)
    }
  }, { account })
}

/**
 * @param {Innertube} innertube
 * @param {string} params
 * @param {string} failure what failed, for the error
 */
async function performPostAction(innertube, params, failure) {
  const response = await innertube.actions.execute('/comment/perform_comment_action', { actions: [params] })
  // YouTube answers the same for posts that do not exist.
  if (!(response.data?.actionResults ?? []).some(result => result?.status === 'STATUS_SUCCEEDED')) {
    throw new Error(`YouTube did not ${failure}`)
  }
}

/**
 * Votes for a choice of a post's poll, which moves an earlier vote, or takes
 * the vote for it back. Answers quizzes too.
 * @param {string} postId
 * @param {string} channelId the post's channel
 * @param {number} choiceIndex
 * @param {boolean} vote
 * @param {YouTubeAccount | null} [account] votes as this sign-in and channel instead of the ones in use
 * @param {boolean} [isCorrectAnswer] whether the choice is a quiz's correct answer, unset for polls
 */
export async function voteInYouTubePoll(postId, channelId, choiceIndex, vote, account, isCorrectAnswer = undefined) {
  await withAccount(innertube => performPostAction(innertube, pollVoteParams(postId, channelId, choiceIndex, vote, isCorrectAnswer),
    vote ? 'count the vote' : 'remove the vote'), { account })
}

/**
 * @param {string} postId
 * @param {string} channelId the post's channel
 * @param {'like' | 'unlike' | 'dislike' | 'undislike'} action
 * @param {YouTubeAccount | null} [account] rates as this sign-in and channel instead of the ones in use
 */
export async function rateYouTubePost(postId, channelId, action, account) {
  await withAccount(innertube => performPostAction(innertube, postRatingParams(action, postId, channelId), `${action} the post`), { account })
}

/**
 * Reads the account's whole watch history, newest first.
 * @param {(count: number) => void} onProgress gets the number of entries read so far
 * @returns {Promise<import('./youtube-account-parsers.js').YouTubeHistoryVideo[]>}
 */
export async function getYouTubeWatchHistory(onProgress) {
  const account = getAccount()
  return await withAccount(async innertube => {
    let page = await browse(innertube, { browseId: 'FEhistory' }, parseWatchHistoryPage)
    const videos = [...page.videos]
    // A repeated page would only lead to itself again.
    const read = new Set()
    while (page.continuation && !read.has(page.continuation)) {
      read.add(page.continuation)
      onProgress(videos.length)
      throwIfSignedOut(account)
      page = await browse(innertube, { continuation: page.continuation }, parseWatchHistoryPage)
      videos.push(...page.videos)
    }
    throwIfSignedOut(account)
    return videos
  }, { account })
}

/** @returns {Promise<boolean>} whether the account's watch history is paused, on every device */
export async function isYouTubeWatchHistoryPaused() {
  return await withAccount(async innertube => {
    const { paused } = await browse(innertube, { browseId: 'FEhistory' }, parseWatchHistoryPage)
    if (paused === null) throw new Error('YouTube did not say whether the watch history is paused')
    return paused
  })
}

/** @param {boolean} paused pauses the account's watch history on every device, or turns it on */
export async function setYouTubeWatchHistoryPaused(paused) {
  await withAccount(innertube => innertube.actions.execute(paused ? '/history/pause_watch_history' : '/history/resume_watch_history', {}))
}

/**
 * @param {Innertube} innertube a session signed in with the Tizen client and user agent
 * @param {string} videoId
 * @param {number | undefined} signatureTimestamp the player script's, which its stream URLs are deciphered with
 * @returns {Promise<any>} the raw /player response
 */
async function requestPlayer(innertube, videoId, signatureTimestamp) {
  const { data } = await innertube.actions.execute('/player', {
    videoId,
    racyCheckOk: true,
    contentCheckOk: true,
    playbackContext: { contentPlaybackContext: { signatureTimestamp } },
    parse: false
  })
  return data
}

/**
 * Requests a video's /player response as the account. YouTube answers it with
 * streams where it asks signed-out viewers to sign in, as for a bot check or an
 * age restriction. Unlike the WEB streams, they need no PO token, but the
 * player script still deciphers them.
 * @param {string} videoId
 * @param {number | undefined} signatureTimestamp
 * @returns {Promise<{ data: any, client: typeof TIZEN_CLIENT }>} the raw /player response and the client it was requested as
 */
export async function getYouTubeAccountPlayerResponse(videoId, signatureTimestamp) {
  const data = await withAccount(innertube => requestPlayer(innertube, videoId, signatureTimestamp),
    { userAgent: 'tizen', client: TIZEN_CLIENT })
  return { data, client: TIZEN_CLIENT }
}

/** @type {Promise<number | undefined> | null} */
let signatureTimestamp = null

/**
 * Adds the video to the account's watch history, as YouTube's TV apps do when
 * playback starts. Paused history stays paused.
 * @param {string} videoId
 */
export async function addToYouTubeWatchHistory(videoId) {
  // The history belongs to the channel that started playback, even if the
  // user switches channels while this runs.
  const account = getAccount()
  const pageId = account?.pageId ?? null

  // An older player's timestamp keeps working for days.
  signatureTimestamp ??= getLocalSignatureTimestamp().catch(error => {
    signatureTimestamp = null
    throw error
  })
  const timestamp = await signatureTimestamp

  await withAccount(async innertube => {
    const data = await requestPlayer(innertube, videoId, timestamp)
    const trackingUrl = parseWatchHistoryUrl(data)
    if (!trackingUrl) {
      signatureTimestamp = null
      throw new Error(`YouTube did not return a watch history URL: ${data?.playabilityStatus?.status}`)
    }

    const url = new URL(trackingUrl.replace('https://s.youtube.com/', 'https://www.youtube.com/'))
    const cpn = Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[byte & 63]).join('')
    for (const [key, value] of Object.entries({ ver: '2', c: TIZEN_CLIENT.clientName, cver: TIZEN_CLIENT.clientVersion, cpn, fmt: '251', rtn: '0', rt: '0' })) {
      url.searchParams.set(key, value)
    }

    // Signing out or turning history off while the player loaded must not
    // add the video afterwards.
    throwIfSignedOut(account)
    if (!store.getters.getYouTubeAccountWatchHistory) return
    const ping = await localApiFetch(url, {
      headers: {
        Authorization: `Bearer ${innertube.session.oauth.oauth2_tokens.access_token}`,
        ...(pageId ? { 'X-Goog-PageId': pageId } : {})
      }
    })
    if (!ping.ok) throw new Error(`YouTube did not add the video to the watch history: ${ping.status}`)
  }, { userAgent: 'tizen', account, client: TIZEN_CLIENT })
}
