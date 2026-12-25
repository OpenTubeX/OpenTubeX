import store from '../store/index'
import packageDetails from '../../../package.json'
import { selectSponsorBlockFullVideoLabel } from './player/sponsorBlockFullVideo'

const SPONSOR_BLOCK_ID_CHARSET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
const SPONSOR_BLOCK_USER_ID_LENGTH = 30
// Each entry covers every video sharing a hash prefix, so cards with the same
// prefix and remounted cards reuse one response.
const SPONSOR_BLOCK_VIDEO_LABEL_CACHE_SIZE = 256
/** @type {Map<string, Promise<{ videoID: string, segments: object[] }[]>>} */
const sponsorBlockVideoLabelCache = new Map()
const VIDEO_HASH_CACHE_SIZE = 1024
/** @type {Map<string, Promise<string>>} */
const videoHashCache = new Map()

/**
 * SponsorBlock answers failed requests with a plain-text reason, which the
 * submission UI shows. It labels those `text/html`, so the body decides: proxies
 * and gateways in front of it answer with an HTML page, which reduces to its
 * title or status line. An empty body yields no message, so callers can fall
 * back to their own.
 * @param {Response} response
 * @returns {Promise<string>}
 */
async function readSponsorBlockErrorMessage(response) {
  const body = (await response.text()).trim()
  if (body === '') {
    return ''
  }

  // Parsing decodes character references in the title; DOMParser runs no scripts.
  const page = new DOMParser().parseFromString(body, 'text/html')
  if (page.title !== '') {
    return page.title
  }

  // The parser adds the document wrappers itself, so an error page is told
  // apart by a doctype, elements, or wrappers and comments written in the body.
  // Character references and a stray `<` alone leave plain text as it is.
  const isPage = page.doctype !== null ||
    page.head.childElementCount > 0 ||
    page.body.childElementCount > 0 ||
    /<\/?(?:html|head|body)\b|<!--/i.test(body)
  if (!isPage) {
    return body
  }

  return `HTTP ${response.status} ${response.statusText}`.trim()
}

function generateSponsorBlockUserId() {
  const randomValues = new Uint32Array(SPONSOR_BLOCK_USER_ID_LENGTH)
  crypto.getRandomValues(randomValues)

  return Array.from(randomValues, value => {
    return SPONSOR_BLOCK_ID_CHARSET[value % SPONSOR_BLOCK_ID_CHARSET.length]
  }).join('')
}

/**
 * SponsorBlock and DeArrow look videos up by the same hash prefix and list
 * cards request both, so the digest only runs once per video.
 * @param {string} videoId
 * @returns {Promise<string>}
 */
function getVideoHash(videoId) {
  let hash = videoHashCache.get(videoId)

  if (!hash) {
    hash = digestVideoHash(videoId)

    if (videoHashCache.size >= VIDEO_HASH_CACHE_SIZE) {
      videoHashCache.delete(videoHashCache.keys().next().value)
    }
    videoHashCache.set(videoId, hash)
  }

  return hash
}

async function digestVideoHash(videoId) {
  const videoIdBuffer = new TextEncoder().encode(videoId)

  const hashBuffer = await crypto.subtle.digest('SHA-256', videoIdBuffer)
  const hashArray = new Uint8Array(hashBuffer)

  return hashArray[0].toString(16).padStart(2, '0') +
    hashArray[1].toString(16).padStart(2, '0')
}

/** @type {Map<string, Promise<string>>} */
const userHashCache = new Map()
const USER_HASH_CACHE_LIMIT = 8

async function getUserHash(userId) {
  const cached = userHashCache.get(userId)
  if (cached) return cached
  const textEncoder = new TextEncoder()
  const pending = (async () => {
    let hashHex = userId
    for (let round = 0; round < 5000; round++) {
      const hashBuffer = await crypto.subtle.digest('SHA-256', textEncoder.encode(hashHex))
      const bytes = new Uint8Array(hashBuffer)
      let next = ''
      for (let i = 0; i < bytes.length; i++) {
        const b = bytes[i]
        next += b < 16 ? `0${b.toString(16)}` : b.toString(16)
      }
      hashHex = next
    }
    return hashHex
  })().catch(error => {
    // A retry after this request was evicted keeps its own entry
    if (userHashCache.get(userId) === pending) userHashCache.delete(userId)
    throw error
  })
  if (userHashCache.size >= USER_HASH_CACHE_LIMIT) {
    userHashCache.delete(userHashCache.keys().next().value)
  }
  userHashCache.set(userId, pending)
  return pending
}

/**
 * @typedef {'sponsor' | 'selfpromo' | 'interaction' | 'intro' | 'outro' | 'preview' | 'hook' | 'music_offtopic' | 'filler' | 'poi_highlight' | 'exclusive_access' | 'chapter'} SponsorBlockCategory
 */

/**
 * @typedef {'skip' | 'mute' | 'full' | 'poi' | 'chapter'} SponsorBlockActionType
 */

/**
 * @param {string} videoId
 * @param {SponsorBlockCategory[]} categories
 * @param {SponsorBlockActionType[]} [actionTypes=['skip']]
 * @returns {Promise<{
 *   UUID: string,
 *   actionType: string,
 *   category: SponsorBlockCategory,
 *   description: string,
 *   locked: 1|0,
 *   segment: [
 *     number,
 *     number
 *   ],
 *   videoDuration: number,
 *   votes: number
 * }[]>}
 */
export async function sponsorBlockSkipSegments(videoId, categories, actionTypes = ['skip']) {
  const videoIdHashPrefix = await getVideoHash(videoId)
  const requestUrl = `${store.getters.getSponsorBlockUrl}/api/skipSegments/${videoIdHashPrefix}` +
    `?categories=${encodeURIComponent(JSON.stringify(categories))}` +
    `&actionTypes=${encodeURIComponent(JSON.stringify(actionTypes))}`

  try {
    const response = await fetch(requestUrl)

    // 404 means that there are no segments registered for the video
    if (response.status === 404) {
      return []
    }

    // Sometimes the sponsor block server goes down or returns other errors
    if (!response.ok) {
      throw new Error(await readSponsorBlockErrorMessage(response))
    }

    const json = await response.json()

    const emptyArray = []
    return json
      .flatMap((result) => result.videoID === videoId ? result.segments : emptyArray)
  } catch (error) {
    console.error('failed to fetch SponsorBlock segments', requestUrl, error)
    throw error
  }
}

/**
 * @param {string} videoId
 * @returns {Promise<{
 *   UUID: string,
 *   actionType: 'full',
 *   category: 'sponsor' | 'exclusive_access' | 'selfpromo',
 *   locked: 1|0,
 *   segment: [0, 0],
 *   videoDuration: number,
 *   votes: number
 * } | null>}
 */
export async function getSponsorBlockVideoLabel(videoId) {
  const sponsorBlockUrl = store.getters.getSponsorBlockUrl
  const videoIdHashPrefix = await getVideoHash(videoId)
  const cacheKey = `${sponsorBlockUrl}:${videoIdHashPrefix}`
  let results = sponsorBlockVideoLabelCache.get(cacheKey)

  if (!results) {
    const requestUrl = `${sponsorBlockUrl}/api/videoLabels/${videoIdHashPrefix}`

    results = (async () => {
      try {
        const response = await fetch(requestUrl)
        // 404 means that no video with this hash prefix has labels
        if (response.status === 404) {
          return []
        }

        if (!response.ok) {
          throw new Error(await readSponsorBlockErrorMessage(response))
        }

        return await response.json()
      } catch (error) {
        if (sponsorBlockVideoLabelCache.get(cacheKey) === results) sponsorBlockVideoLabelCache.delete(cacheKey)
        console.error('failed to fetch SponsorBlock video label', requestUrl, error)
        throw error
      }
    })()

    if (sponsorBlockVideoLabelCache.size >= SPONSOR_BLOCK_VIDEO_LABEL_CACHE_SIZE) {
      sponsorBlockVideoLabelCache.delete(sponsorBlockVideoLabelCache.keys().next().value)
    }
    sponsorBlockVideoLabelCache.set(cacheKey, results)
  }

  const segments = (await results).find(result => result.videoID === videoId)?.segments ?? []
  return selectSponsorBlockFullVideoLabel(segments)
}

/** @type {Map<string, Promise<Record<string, object>>>} */
const deArrowPrefixCache = new Map()
const DE_ARROW_PREFIX_CACHE_SIZE = 256

/** @type {Map<string, Promise<object | undefined>>} */
const pendingDeArrowData = new Map()

export function deArrowData(videoId) {
  // Cards showing the same video (for example on overlapping home shelves)
  // share one request until the result lands in the store cache.
  let pending = pendingDeArrowData.get(videoId)
  if (pending === undefined) {
    pending = fetchDeArrowData(videoId).finally(() => pendingDeArrowData.delete(videoId))
    pendingDeArrowData.set(videoId, pending)
  }
  return pending
}

/**
 * Looks up a video's DeArrow branding and stores it in the DeArrow cache, also
 * when it has none, so cards and the watch page don't ask again. Failed
 * requests leave the cache empty so the next lookup retries.
 * @param {string} videoId
 * @returns {Promise<boolean>} whether the cache now has an entry for the video
 */
export async function loadDeArrowBranding(videoId) {
  const cacheData = { videoId, title: null, videoDuration: null, thumbnail: null, thumbnailTimestamp: null }

  let data
  try {
    data = await deArrowData(videoId)
  } catch {
    // Already logged
    return false
  }

  if (Array.isArray(data?.titles) && typeof data.titles[0]?.title === 'string' && (data.titles[0].locked || data.titles[0].votes >= 0)) {
    // remove dearrow formatting markers https://github.com/ajayyy/DeArrow/blob/0da266485be902fe54259214c3cd7c942f2357c5/src/titles/titleFormatter.ts#L460
    cacheData.title = data.titles[0].title.replaceAll(/(^|\s)>(\S)/g, '$1$2').trim()
  }

  if (Array.isArray(data?.thumbnails) && data.thumbnails.length > 0 && (data.thumbnails[0].locked || data.thumbnails[0].votes >= 0)) {
    cacheData.thumbnailTimestamp = data.thumbnails[0].timestamp
  } else if (data?.videoDuration != null) {
    cacheData.thumbnailTimestamp = data.videoDuration * data.randomTime
  }

  cacheData.videoDuration = data?.videoDuration ? Math.floor(data.videoDuration) : null

  store.commit('addVideoToDeArrowCache', cacheData)
  return true
}

async function fetchDeArrowData(videoId) {
  const sponsorBlockUrl = store.getters.getSponsorBlockUrl
  const videoIdHashPrefix = await getVideoHash(videoId)
  const cacheKey = `${sponsorBlockUrl}:${videoIdHashPrefix}`
  let prefixRequest = deArrowPrefixCache.get(cacheKey)

  if (!prefixRequest) {
    const requestUrl = `${sponsorBlockUrl}/api/branding/${videoIdHashPrefix}`
    prefixRequest = (async () => {
      try {
        const response = await fetch(requestUrl)
        // 404 means that there are no segments registered for this hash prefix
        if (response.status === 404) {
          return {}
        }
        // Other failures are temporary; callers must not cache them as "no data".
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`)
        }
        return await response.json()
      } catch (error) {
        if (deArrowPrefixCache.get(cacheKey) === prefixRequest) deArrowPrefixCache.delete(cacheKey)
        console.error('failed to fetch DeArrow data', requestUrl, error)
        throw error
      }
    })()

    if (deArrowPrefixCache.size >= DE_ARROW_PREFIX_CACHE_SIZE) {
      deArrowPrefixCache.delete(deArrowPrefixCache.keys().next().value)
    }
    deArrowPrefixCache.set(cacheKey, prefixRequest)
  }

  const json = await prefixRequest
  return json[videoId] ?? undefined
}

export async function deArrowThumbnail(videoId, timestamp) {
  let requestUrl = `${store.getters.getDeArrowThumbnailGeneratorUrl}/api/v1/getThumbnail?videoID=` + videoId
  if (timestamp != null) {
    requestUrl += `&time=${timestamp}`
  }

  try {
    const response = await fetch(requestUrl)

    // 204 means that there are no thumbnails found for the video
    if (response.status === 204) {
      return undefined
    }

    if (response.ok) {
      return response.url
    }

    // this usually means that a thumbnail was not generated on the server yet so we'll log the error but otherwise ignore it.
    const json = await response.json()
    console.error(json)
    return undefined
  } catch (error) {
    console.error('failed to fetch DeArrow data', requestUrl, error)
    throw error
  }
}

/**
 * @param {string} rawUserId
 * @returns {string}
 */
export function validateSponsorBlockUserId(rawUserId) {
  return rawUserId.trim()
}

/**
 * @returns {string}
 */
function getExistingSponsorBlockUserId() {
  const importedUserId = validateSponsorBlockUserId(store.getters.getSponsorBlockUserId)
  return importedUserId || store.getters.getSponsorBlockGeneratedUserId
}

/**
 * @returns {Promise<{
 *   segmentCount: number,
 *   viewCount: number,
 *   minutesSaved: number
 * } | null>}
 */
export async function getSponsorBlockContributionStats() {
  const userId = getExistingSponsorBlockUserId()
  if (userId === '') {
    return null
  }

  const searchParams = new URLSearchParams({
    publicUserID: await getUserHash(userId),
    values: JSON.stringify(['segmentCount', 'viewCount', 'minutesSaved'])
  })
  const requestUrl = `${store.getters.getSponsorBlockUrl}/api/userInfo?${searchParams}`

  try {
    const response = await fetch(requestUrl)
    if (!response.ok) {
      throw new Error(await readSponsorBlockErrorMessage(response))
    }

    const stats = await response.json()
    return Object.fromEntries(
      ['segmentCount', 'viewCount', 'minutesSaved'].map((key) => {
        const value = Number(stats[key])
        return [key, Number.isFinite(value) && value >= 0 ? value : 0]
      })
    )
  } catch (error) {
    console.error('failed to fetch SponsorBlock contribution stats', requestUrl, error)
    throw error
  }
}

/**
 * @returns {Promise<string>}
 */
export async function getOrCreateSponsorBlockUserId() {
  const importedUserId = validateSponsorBlockUserId(store.getters.getSponsorBlockUserId)
  if (importedUserId !== '') {
    return importedUserId
  }

  let generatedUserId = store.getters.getSponsorBlockGeneratedUserId
  if (generatedUserId === '') {
    generatedUserId = generateSponsorBlockUserId()
    await store.dispatch('updateSponsorBlockGeneratedUserId', generatedUserId)
  }

  return generatedUserId
}

/**
 * @param {string} videoId
 * @param {number} videoDuration
 * @param {{
 *   segment: [number, number]
 *   category: SponsorBlockCategory
 *   actionType: 'skip' | 'mute' | 'full' | 'poi'
 *   description: string
 * }[]} segments
 */
export async function submitSponsorBlockSegments(videoId, videoDuration, segments) {
  const userID = await getOrCreateSponsorBlockUserId()
  const requestUrl = `${store.getters.getSponsorBlockUrl}/api/skipSegments`

  try {
    const response = await fetch(requestUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        videoID: videoId,
        userID,
        videoDuration,
        userAgent: `${packageDetails.productName}/${packageDetails.version}`,
        segments
      })
    })

    if (!response.ok) {
      const error = new Error(await readSponsorBlockErrorMessage(response))
      error.name = `SponsorBlockSubmitError:${response.status}`
      throw error
    }

    return await response.json()
  } catch (error) {
    console.error('failed to submit SponsorBlock segments', requestUrl, error)
    throw error
  }
}

/**
 * @param {string} videoId
 * @param {string} uuid
 * @param {0|1|20|SponsorBlockCategory} vote
 */
export async function voteOnSponsorBlockSegment(videoId, uuid, vote) {
  const userID = await getOrCreateSponsorBlockUserId()
  const searchParams = new URLSearchParams({
    UUID: uuid,
    videoID: videoId,
    userID,
    ...(typeof vote === 'string' ? { category: vote } : { type: String(vote) })
  })
  const requestUrl = `${store.getters.getSponsorBlockUrl}/api/voteOnSponsorTime?${searchParams}`

  try {
    const response = await fetch(requestUrl, { method: 'POST' })

    if (!response.ok) {
      const error = new Error(await readSponsorBlockErrorMessage(response))
      error.name = `SponsorBlockVoteError:${response.status}`
      throw error
    }
  } catch (error) {
    console.error('failed to vote on SponsorBlock segment', requestUrl, error)
    throw error
  }
}
