// @ts-check
// Details of the entries on screen that other requests bring: channel avatars,
// DeArrow's titles and thumbnails, SponsorBlock's labels, original titles, and
// reminders of premieres. Lists ask for them entry by entry as they appear.
import { shallowReactive } from 'vue'
import store from '../../renderer/store/index'
import { youtubeImageUrlToInvidious } from '../../renderer/helpers/api/invidious-image-url'
import { getLocalVideoChannels } from '../../renderer/helpers/api/lazyVideoLookups'
import { fetchChannelInfo, getCachedChannelInfo, runChannelRequest } from '../../renderer/helpers/channel-preferences'
import { isExternalMediaHistoryId } from '../../renderer/helpers/externalMediaHistory'
import { showsOriginalText } from '../../renderer/helpers/original-text.js'
import { isOriginalTitleOutdated, noteOriginalTitleShown, reportOriginalTitle } from '../../renderer/helpers/originalFeedTitles.js'
import { getResultAuthorThumbnailUrl } from '../../renderer/helpers/result-channel-avatar'
import { findFollowedChannel } from '../../renderer/helpers/platformFeed'
import { getPollVote, loadPollResults } from '../../renderer/helpers/postInteractions'
import { getSponsorBlockVideoLabel, loadDeArrowBranding, loadDeArrowThumbnail } from '../../renderer/helpers/sponsorblock.js'
import { getCachedOembedInfo, getOembedInfo } from '../../renderer/helpers/utils'
import { isCollaborativeVideoAuthor } from '../../renderer/helpers/video-collaborators'
import { isSignedInToYouTube } from '../../renderer/helpers/youtube-account-state'
import { findPlatformMetadata, getPlatformChannelKey, parsePlatformChannelKey } from '../../platforms/routes.js'
import { syncReminder } from '../actions/reminders.js'
import { unwrapEntry } from './filters.js'
import { postSource } from './richText.js'
import { wantTranslation } from './translations.js'

/** @typedef {import('./context.js').ItemContext} ItemContext */

const MAX_KEPT = 3000

/**
 * A reactive map that forgets its oldest entries.
 * @template T
 * @returns {{ get: (key: string) => T | undefined, has: (key: string) => boolean, set: (key: string, value: T) => void, delete: (key: string) => void }}
 */
function createCache() {
  /** @type {Map<string, any>} */
  const values = shallowReactive(new Map())
  return {
    get: key => values.get(key),
    has: key => values.has(key),
    delete: key => { values.delete(key) },
    set(key, value) {
      values.set(key, value)
      if (values.size > MAX_KEPT) values.delete(/** @type {string} */ (values.keys().next().value))
    }
  }
}

/** Avatars that a lookup found, by channel. The key of a channel of another platform names the platform. */
const avatars = createCache()
/** The channels of videos that name several as their author, by video. */
export const collaborators = createCache()
/** @type {ReturnType<typeof createCache<'sponsor' | 'selfpromo' | 'exclusive_access' | null>>} */
export const sponsorLabels = createCache()
/** @type {ReturnType<typeof createCache<{ title?: string, author?: string }>>} */
export const originalTexts = createCache()
/** @type {ReturnType<typeof createCache<string>>} */
export const originalChannelNames = createCache()
/** Videos whose original details the user shows instead of DeArrow's. */
export const deArrowOriginals = shallowReactive(new Set())

/**
 * @param {unknown} url
 * @returns {string | null}
 */
export function imageUrl(url) {
  if (typeof url !== 'string' || url === '') return null
  const absolute = url.startsWith('//') ? `https:${url}` : url
  return store.getters.getBackendPreference === 'invidious'
    ? youtubeImageUrlToInvidious(absolute, store.getters.getCurrentInvidiousInstanceUrl)
    : absolute
}

/**
 * The avatars of a video's or playlist's channels as far as they are known.
 * @param {any} data
 * @param {string | null} channelId
 * @returns {(string | null)[]}
 */
export function channelAvatars(data, channelId) {
  const known = imageUrl(getResultAuthorThumbnailUrl(data) ??
    getCachedChannelInfo(/** @type {string} */ (channelId), store.getters.getSubscribedChannelsById)?.thumbnail) ??
    (channelId ? imageUrl(avatars.get(channelId)) ?? imageUrl(store.getters.getChannelThumbnail(channelId)) : null)
  const channels = data.collaborators?.length > 0 ? data.collaborators : collaborators.get(data.videoId)
  return channels?.length > 0
    ? channels.map((/** @type {{ thumbnail?: string }} */ channel, /** @type {number} */ index) => imageUrl(channel.thumbnail) ?? (index === 0 ? known : null))
    : [known]
}

/**
 * @param {{ platform?: string | null, channelId?: string | null, avatar?: string | null }} channel
 * @returns {string | null}
 */
export function platformAvatar({ platform, channelId, avatar }) {
  if (avatar) return avatar
  if (!platform || !channelId) return null
  return findFollowedChannel(platform, channelId)?.avatar || avatars.get(getPlatformChannelKey({ platform, id: channelId })) || null
}

function backend() {
  return { preference: store.getters.getBackendPreference, fallback: store.getters.getBackendFallback }
}

/** Requests that run or already ended without a result. @type {Set<string>} */
const requested = new Set()

/**
 * @param {string} key
 * @param {() => Promise<unknown>} request resolves to false when it failed, which allows it again
 */
function once(key, request) {
  if (requested.has(key)) return
  requested.add(key)
  if (requested.size > MAX_KEPT) requested.delete(/** @type {string} */ (requested.values().next().value))
  request().then(result => {
    if (result === false) requested.delete(key)
  }).catch(error => {
    requested.delete(key)
    console.warn(`Could not load ${key}`, error)
  })
}

/** @param {string} channelId */
function loadAvatar(channelId) {
  once(`avatar ${channelId}`, async () => {
    const info = await fetchChannelInfo(channelId, backend(), { throttle: true })
    if (info?.thumbnail) avatars.set(channelId, info.thumbnail)
    return info !== null
  })
}

/** @param {any} data @param {string | null} channelId */
function wantAvatar(data, channelId) {
  if (store.getters.getHideChannelAvatars || data.collaborators?.length > 0) return
  const [known] = channelAvatars(data, channelId)
  const collaborative = data.hasCollaborators ||
    (channelId == null && data.videoId && (known === null || isCollaborativeVideoAuthor(data.author)))
  if (collaborative && !collaborators.has(data.videoId)) {
    if (store.getters.getBackendPreference !== 'local') return
    once(`channels ${data.videoId}`, async () => {
      const channels = await runChannelRequest(() => getLocalVideoChannels(data.videoId), () => true)
      if (channels?.length) collaborators.set(data.videoId, channels)
      else if (known === null && channelId) loadAvatar(channelId)
    })
  } else if (known === null && channelId) {
    loadAvatar(channelId)
  }
}

/** Every card shares these requests, so none of them ends with the card that asked first. */
const KEPT = new AbortController().signal

/** @param {string} videoId */
function wantDeArrow(videoId) {
  const { getters } = store
  const thumbnails = getters.getUseDeArrowThumbnails && getters.getThumbnailPreference !== 'hidden'
  if (!getters.getUseDeArrowTitles && !thumbnails) return
  once(`dearrow ${videoId} ${thumbnails}`, async () => {
    if (!getters.getDeArrowCache[videoId] && !await loadDeArrowBranding(videoId, KEPT)) return false
    const entry = getters.getDeArrowCache[videoId]
    if (!thumbnails || !entry || entry.thumbnail != null) return true
    return loadDeArrowThumbnail(entry, KEPT)
  })
}

/** @param {any} video @param {ItemContext} context */
function wantOriginalText(video, context) {
  if (store.getters.getAvoidTranslation !== 'entire_app') return
  const { videoId, title: feedTitle } = video
  once(`original ${videoId} ${feedTitle}`, async () => {
    const cached = getCachedOembedInfo(videoId)
    const usable = cached !== null && (typeof feedTitle !== 'string' || !isOriginalTitleOutdated(cached, feedTitle))
    const loaded = usable ? cached : await getOembedInfo(videoId, { refresh: cached !== null })
    // If a lookup fails, an outdated original is still closer to the creator's title than the translation.
    const info = loaded ?? cached
    if (info === null) return false
    const showsTitle = await showsOriginalText(info.title, feedTitle)
    if (loaded !== null && typeof feedTitle === 'string') {
      noteOriginalTitleShown(info, feedTitle)
      if (store.getters.getEnableVideoMetadataCache && !context.incognito) reportOriginalTitle(videoId, feedTitle, info.title, info.fetchedAt)
    }
    // oEmbed only names the uploader, so collaborations keep every channel.
    const single = !(video.collaborators?.length > 0) && !(video.hasCollaborators ?? isCollaborativeVideoAuthor(video.author))
    originalTexts.set(videoId, { ...(showsTitle ? { title: info.title } : {}), ...(info.author && single ? { author: info.author } : {}) })
    return loaded !== null
  })
}

/** @param {any} video @param {ItemContext} context */
function wantVideoDetails(video, context) {
  const { videoId } = video
  if (!videoId || isExternalMediaHistoryId(videoId)) return
  wantAvatar(video, video.authorId ?? video.collaborators?.[0]?.id ?? null)
  wantDeArrow(videoId)
  wantOriginalText(video, context)
  if (store.getters.getUseSponsorBlock && !sponsorLabels.has(videoId)) {
    once(`sponsorblock ${videoId}`, async () => {
      const label = await getSponsorBlockVideoLabel(videoId)
      sponsorLabels.set(videoId, /** @type {any} */ (label)?.category ?? null)
    })
  }
  syncReminder(video, originalTexts.get(videoId)?.title ?? video.title ?? '')
}

/** @param {{ platform?: string | null, channelId?: string | null, avatar?: string | null }} channel */
function wantPlatformAvatar({ platform, channelId, avatar }) {
  if (store.getters.getHideChannelAvatars || !platform || !channelId || platformAvatar({ platform, channelId, avatar })) return
  // Their channel pages are too heavy to load for an avatar.
  if (findPlatformMetadata(platform)?.heavyChannels) return
  loadAvatar(getPlatformChannelKey({ platform, id: channelId }))
}

/** @param {any} post @param {ItemContext} context */
function wantPostDetails(post, context) {
  wantTranslation('post', postSource(post.postText))
  const attachment = post.postContent
  if (attachment?.type === 'video') {
    wantVideoDetails(attachment.content, context)
  } else if (attachment?.type === 'sharedPost' && attachment.content) {
    wantPostDetails(attachment.content, context)
  } else if (attachment?.type === 'poll' && post.authorId && isSignedInToYouTube(store.getters) && getPollVote(post.postId) !== null) {
    // A vote made before, for example before a restart, shows the shares too.
    loadPollResults(post.postId, post.authorId)
  }
}

/**
 * Loads what an entry that came on screen lacks.
 * @param {any} data
 * @param {ItemContext} context
 */
export function wantDetails(data, context) {
  const { type, entry } = unwrapEntry(data, context)
  switch (type) {
    case 'video':
    case 'shortVideo':
      if (isExternalMediaHistoryId(entry.videoId)) {
        const channel = parsePlatformChannelKey(entry.authorId)
        wantPlatformAvatar({ platform: channel?.platform, channelId: channel?.id, avatar: entry.authorThumbnail })
      } else {
        wantVideoDetails(entry, context)
      }
      break
    case 'media':
      wantPlatformAvatar({ platform: entry.platform, channelId: entry.channelId, avatar: context.avatar || entry.authorAvatar })
      break
    case 'playlist': {
      const channelId = entry.dataSource === 'local' ? entry.channelId : entry.authorId
      if (entry._id == null && channelId) wantAvatar(entry, channelId)
      break
    }
    case 'channel':
      if (store.getters.getAvoidTranslation === 'entire_app' && entry.dataSource === 'local' && !entry.isGame && !originalChannelNames.has(entry.id)) {
        once(`channel name ${entry.id}`, async () => {
          const { getOriginalChannelName } = await import('../../renderer/helpers/api/local')
          const name = await getOriginalChannelName(entry.id)
          if (!name) return false
          originalChannelNames.set(entry.id, name)
          if (store.getters.getSubscribedChannelIdSet.has(entry.id)) store.dispatch('updateSubscriptionDetails', { channelId: entry.id, channelName: name })
          return true
        })
      }
      break
    case 'community':
      wantPostDetails(entry, context)
      break
  }
}
