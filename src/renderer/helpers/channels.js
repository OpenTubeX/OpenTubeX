import { invidiousGetChannelId, invidiousGetChannelInfo, youtubeImageUrlToInvidious } from './api/invidious'
import { getLocalChannel, getLocalChannelId, parseLocalChannelHeader, parseLocalSubscriberCount } from './api/local'
import { parseInRequestLanguage } from './youtube-text'
import { requestWithFallback } from './api/fallback'

export const isMissingChannelError = err => err?.message === 'This channel does not exist.'

/**
 * @param {string} id
 * @param {{
 *   preference: string,
 *   fallback: boolean,
 * }} backendOptions
 * @returns {Promise<{ channel: any, fromInvidiousApi: boolean } | { invalid: true }>}
 */
async function findChannelById(id, backendOptions) {
  let requests = 0
  try {
    const { api, result } = await requestWithFallback({
      local: signal => { requests++; return getLocalChannel(id, signal) },
      invidious: signal => { requests++; return invidiousGetChannelInfo(id, signal) },
    }, {
      backend: backendOptions.preference,
      fallback: backendOptions.fallback,
      canFallBack: err => !isMissingChannelError(err),
    })
    return { channel: result, fromInvidiousApi: api === 'invidious' }
  } catch (err) {
    // don't bother with fallback if channel doesn't exist. Only the preferred
    // backend decides that; a fallback's answer is reported as an error.
    if (requests === 1 && isMissingChannelError(err)) {
      return { invalid: true }
    }
    throw err
  }
}

/**
 * @param {string} id
 * @param {{
 *   preference: string,
 *   fallback: boolean,
 * }} backendOptions
 * @returns {Promise<{icon: string, iconHref: string, preferredName: string} | { invalidId: boolean }>}
 */
export async function findChannelTagInfo(id, backendOptions) {
  if (!checkYoutubeChannelId(id)) return { invalidId: true }
  try {
    const result = await findChannelById(id, backendOptions)
    if (result.invalid) return { invalidId: true }

    // Parse the response of the backend that answered, which differs from the preferred one after a fallback
    const { channel, fromInvidiousApi } = result
    if (fromInvidiousApi) {
      return {
        preferredName: channel.author,
        // Yattee servers can return channels without avatars
        icon: channel.authorThumbnails[0]?.url ?? ''
      }
    } else {
      if (channel.alert) return { invalidId: true }

      const { name, thumbnailUrl } = parseLocalChannelHeader(channel)

      return {
        preferredName: name,
        icon: thumbnailUrl,
        iconHref: `/channel/${id}`
      }
    }
  } catch (err) {
    console.error(err)
    return { preferredName: '', icon: '', iconHref: '', err }
  }
}

/**
 * Check whether Id provided might be a YouTube Id
 * @param {string} id
 * @returns {boolean}
 */
export function checkYoutubeChannelId(id) {
  return /^UC[\w-]{22}$/.test(id)
}

/**
 * Channel ID resolvers that throw when their request fails, so the other backend can answer
 * @type {Record<'local' | 'invidious', (url: string, signal?: AbortSignal) => Promise<string | null>>}
 */
const channelIdResolvers = {
  local: (url, signal) => getLocalChannelId(url, { throwOnRequestFailure: true, signal }),
  invidious: (url, signal) => invidiousGetChannelId(url, { throwOnRequestFailure: true, signal }),
}

/**
 * Resolves a channel URL, such as one with a handle, to the channel's ID with
 * the preferred backend, and its fallback when that one's request fails
 * @param {string} url
 * @param {{ preference: string, fallback: boolean }} backendOptions
 * @returns {Promise<string | null>} null when there is no channel at the URL,
 *   or no backend could be reached
 */
export async function resolveChannelId(url, { preference, fallback }) {
  try {
    const { result } = await requestWithFallback({
      local: signal => channelIdResolvers.local(url, signal),
      invidious: signal => channelIdResolvers.invidious(url, signal),
    }, { backend: preference, fallback })
    return result
  } catch {
    return null
  }
}

/**
 * Loads the ID, name, avatar, handle and subscriber count of a channel with the
 * preferred backend and its fallback.
 * @param {string} channelId the ID, or the handle or name from the URL
 * @param {string} url the youtube.com URL of the channel, to resolve names
 * @param {{ preference: string, fallback: boolean }} backendOptions
 * @param {AbortSignal} signal
 * @returns {Promise<{ id: string, name: string, thumbnail: string | null, handle: string | null, subscriberCount: number | null } | null>}
 * null for channels that were not found
 */
export async function loadChannelSummary(channelId, url, backendOptions, signal) {
  const resolveId = async (getChannelId, requestSignal) => {
    const id = checkYoutubeChannelId(channelId) ? channelId : await getChannelId(url, requestSignal)
    signal.throwIfAborted()
    return id
  }
  /** @param {AbortSignal} requestSignal */
  const loadLocal = async requestSignal => {
    const id = await resolveId(channelIdResolvers.local, requestSignal)
    if (id === null) return null
    const channel = await getLocalChannel(id, requestSignal)
    if (channel.alert) return null
    const { name, thumbnailUrl, handle, subscriberText } = parseLocalChannelHeader(channel)
    const subscriberCount = subscriberText ? parseInRequestLanguage(channel, () => parseLocalSubscriberCount(subscriberText)) : NaN
    return {
      id,
      name,
      thumbnail: thumbnailUrl?.startsWith('//') ? `https:${thumbnailUrl}` : thumbnailUrl ?? null,
      handle,
      subscriberCount: Number.isFinite(subscriberCount) ? subscriberCount : null
    }
  }
  /** @param {AbortSignal} requestSignal */
  const loadInvidious = async requestSignal => {
    const id = await resolveId(channelIdResolvers.invidious, requestSignal)
    if (id === null) return null
    const channel = await invidiousGetChannelInfo(id, requestSignal)
    return {
      id,
      name: channel.author,
      // Yattee servers can return channels without avatars
      thumbnail: youtubeImageUrlToInvidious(channel.authorThumbnails.at(-1)?.url ?? null),
      // Invidious channel responses have no handle.
      handle: null,
      subscriberCount: Number.isFinite(channel.subCount) ? channel.subCount : null
    }
  }
  let result
  try {
    ({ result } = await requestWithFallback({ local: loadLocal, invidious: loadInvidious }, {
      backend: backendOptions.preference,
      fallback: backendOptions.fallback,
      signal,
      canFallBack: err => !isMissingChannelError(err),
    }))
  } catch (err) {
    if (isMissingChannelError(err)) return null
    throw err
  }
  signal.throwIfAborted()
  if (result !== null && (typeof result.name !== 'string' || !result.name.trim())) throw new Error('Channel name unavailable')
  return result
}
