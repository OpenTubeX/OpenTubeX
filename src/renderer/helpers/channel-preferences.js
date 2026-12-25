import i18n from '../i18n/index'
import { getContentLanguageTag } from './content-language'
import { getPlatformFetch } from './platformFetch'
import { ORIGINAL_AUDIO } from './player/defaultAudioTrack'
import { showToast } from './utils'
import { supportsYtDlp } from './ytDlpCapabilities'
import { isKnownPlatform } from '../../platforms/routes'

const checkYoutubeChannelId = id => /^UC[\w-]{22}$/.test(id)
const findChannelTagInfo = (id, backendOptions) =>
  import('./channels').then(module => module.findChannelTagInfo(id, backendOptions))

/** @typedef {'playbackSpeed' | 'videoQuality' | 'audioTrack' | 'subtitlesState' | 'volume'} ChannelPreferenceType */

/**
 * The settings that can be remembered per channel. They are keyed by YouTube
 * channel ID, or for channels of other platforms by `platform:id`, see
 * `getPlatformChannelPreferenceKey` in platformChannelPreferenceKey.js.
 * The values are the keys of the settings that store them.
 * @type {readonly {
 *   type: ChannelPreferenceType,
 *   valuesKey: string,
 *   autoUpdateKey: string
 * }[]}
 */
export const CHANNEL_PREFERENCE_TYPES = Object.freeze([
  {
    type: 'playbackSpeed',
    valuesKey: 'channelPlaybackSpeeds',
    autoUpdateKey: 'autoUpdateChannelPlaybackSpeeds'
  },
  {
    type: 'videoQuality',
    valuesKey: 'channelVideoQualities',
    autoUpdateKey: 'autoUpdateChannelVideoQualities'
  },
  {
    // `original` or a language
    type: 'audioTrack',
    valuesKey: 'channelAudioTracks',
    autoUpdateKey: 'autoUpdateChannelAudioTracks'
  },
  {
    type: 'subtitlesState',
    valuesKey: 'channelSubtitlesStates',
    autoUpdateKey: 'autoUpdateChannelSubtitlesStates'
  },
  {
    type: 'volume',
    valuesKey: 'channelVolumes',
    autoUpdateKey: 'autoUpdateChannelVolumes'
  }
])

/**
 * Parses one of the JSON string settings that map channel ids to a remembered value.
 * @param {string} value
 * @param {string} settingKey used to identify the setting in the error message
 * @returns {Record<string, unknown>}
 */
export function parseChannelPreferences(value, settingKey) {
  try {
    const parsed = JSON.parse(value || '{}')
    return parsed != null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch (error) {
    console.error(`Failed to parse ${settingKey}:`, error)
    return {}
  }
}

/**
 * @param {string} key a setting key, such as `channelPlaybackSpeeds`
 * @returns {string} the name of the store getter that reads it
 */
const getterName = key => `get${key[0].toUpperCase()}${key.slice(1)}`

/**
 * The value saved for a channel, while channel settings are enabled.
 * @param {import('vuex').Store} store
 * @param {string} channelKey see `CHANNEL_PREFERENCE_TYPES`
 * @param {ChannelPreferenceType} type
 * @returns {unknown} `undefined` without a saved value
 */
export function getSavedChannelPreference(store, channelKey, type) {
  if (!store.getters.getEnableChannelSettings || !channelKey) return undefined
  const { valuesKey } = CHANNEL_PREFERENCE_TYPES.find(preference => preference.type === type)
  return parseChannelPreferences(store.getters[getterName(valuesKey)], valuesKey)[channelKey]
}

/**
 * Saves a setting the user changed for a channel, when that setting saves automatically.
 * @param {import('vuex').Store} store
 * @param {string} channelKey see `CHANNEL_PREFERENCE_TYPES`
 * @param {ChannelPreferenceType} type
 * @param {unknown} value
 */
export function autoSaveChannelPreference(store, channelKey, type, value) {
  const { autoUpdateKey } = CHANNEL_PREFERENCE_TYPES.find(preference => preference.type === type)
  if (store.getters.getEnableChannelSettings && store.getters[getterName(autoUpdateKey)]) {
    saveChannelPreference(store, channelKey, type, value)
  }
}

/**
 * YouTube channel IDs never contain a colon, so only platform keys split.
 * @param {string} key
 * @returns {{ platform: string, id: string } | null}
 */
export function parsePlatformChannelPreferenceKey(key) {
  const separator = key.indexOf(':')
  if (separator === -1) return null
  const platform = key.slice(0, separator)
  const id = key.slice(separator + 1)
  return isKnownPlatform(platform) && id ? { platform, id } : null
}

/**
 * @param {string} value `original` or a language
 * @param {(key: string) => string} t
 * @returns {string}
 */
export function getAudioTrackName(value, t) {
  if (value === ORIGINAL_AUDIO) return t('Settings.Channel Settings.Original Audio')
  try {
    return new Intl.DisplayNames([i18n.global.locale.value, 'en'], { type: 'language' }).of(getContentLanguageTag(value)) ?? value
  } catch {
    // Not a valid language tag
    return value
  }
}

/**
 * @param {string} type
 * @param {unknown} value
 * @param {(key: string) => string} t
 * @returns {string}
 */
export function formatChannelPreferenceValue(type, value, t) {
  switch (type) {
    case 'playbackSpeed':
      return `${value}×`
    case 'videoQuality':
      return String(value) === 'auto' ? t('Settings.Player Settings.Default Quality.Auto') : `${value}p`
    case 'audioTrack':
      return getAudioTrackName(String(value), t)
    case 'subtitlesState':
      return value ? '✓' : '✕'
    default:
      return `${Math.round(Number(value) * 100)}%`
  }
}

/** @type {Readonly<Record<string, { message: (t: (key: string) => string) => string, icon: string[] }>>} */
const SAVED_TOASTS = Object.freeze({
  playbackSpeed: { message: t => t('Video.Channel Playback Speed Saved'), icon: ['fas', 'gauge'] },
  videoQuality: { message: t => t('Video.Channel Video Quality Saved'), icon: ['fas', 'film'] },
  audioTrack: { message: t => t('Video.Channel Audio Track Saved'), icon: ['fas', 'headphones'] },
  subtitlesState: { message: t => t('Video.Channel Subtitles State Saved'), icon: ['fas', 'closed-captioning'] },
  volume: { message: t => t('Video.Channel Volume Saved'), icon: ['fas', 'volume-high'] }
})

/**
 * Saves a setting that the user chose to remember for a channel, and confirms it.
 * @param {import('vuex').Store} store
 * @param {string} channelId
 * @param {ChannelPreferenceType} type
 * @param {unknown} value
 * @param {(key: string) => string} t
 */
export async function saveChannelPreferenceWithToast(store, channelId, type, value, t) {
  if (!channelId || value === null) return

  if (await saveChannelPreference(store, channelId, type, value)) {
    const { message, icon } = SAVED_TOASTS[type]
    showToast({ message: `${message(t)}: ${formatChannelPreferenceValue(type, value, t)}`, icon })
  } else {
    showToast({ message: t('Channel.Failed to save subscription settings'), icon: ['fas', 'circle-exclamation'] })
  }
}

/**
 * Edits the saved values of one setting for any number of channels. The store
 * shows the edit right away and applies it again to the saved values, so it
 * keeps the changes that other tabs and windows save meanwhile, even ones this
 * window doesn't show yet. `change` can therefore run more than once.
 * @param {import('vuex').Store} store
 * @param {string} type
 * @param {(values: Record<string, unknown>) => boolean} change edits the values, returns whether they changed
 * @returns {Promise<boolean>} whether the values were saved, `true` when nothing changed
 */
export async function updateChannelPreferences(store, type, change) {
  const preference = CHANNEL_PREFERENCE_TYPES.find(preference => preference.type === type)
  if (!preference) return false

  const { valuesKey } = preference
  const suffix = valuesKey[0].toUpperCase() + valuesKey.slice(1)
  return store.dispatch(`update${suffix}`, (saved) => {
    const values = parseChannelPreferences(saved, valuesKey)
    return change(values) ? JSON.stringify(values) : saved
  })
}

/**
 * @param {import('vuex').Store} store
 * @param {string} channelId
 * @param {string} type
 * @param {unknown} value
 * @returns {Promise<boolean>} whether the value was saved
 */
export function saveChannelPreference(store, channelId, type, value) {
  if (!channelId) return Promise.resolve(false)
  return updateChannelPreferences(store, type, values => {
    values[channelId] = value
    return true
  })
}

/**
 * Remove one saved override without changing the current player state.
 * @param {import('vuex').Store} store
 * @param {string} channelId
 * @param {string} type
 * @param {(value: unknown) => boolean} [shouldRemove] checked against the latest saved value
 * @returns {Promise<boolean>} whether the removal was saved, `true` when nothing was removed
 */
export function removeChannelPreference(store, channelId, type, shouldRemove = () => true) {
  if (!channelId) return Promise.resolve(true)
  return updateChannelPreferences(store, type, values => {
    if (!Object.hasOwn(values, channelId) || !shouldRemove(values[channelId])) return false
    delete values[channelId]
    return true
  })
}

/**
 * @typedef {{ name: string, thumbnail: string }} ChannelInfo
 */

const RESOLVED_CHANNELS_LIMIT = 2000
/**
 * Resolved channels are shared between the components that show them and
 * kept for the lifetime of the session, so that reopening the manager doesn't refetch them.
 * Channels that don't exist are kept as `null`, so their results don't retry.
 * Bounded LRU map so long browsing sessions do not retain unbounded entries.
 * @type {Map<string, ChannelInfo | null>}
 */
const resolvedChannels = new Map()

/**
 * @param {string} channelId
 * @param {ChannelInfo | null} info
 */
function cacheResolvedChannel(channelId, info) {
  resolvedChannels.delete(channelId)
  resolvedChannels.set(channelId, info)
  if (resolvedChannels.size > RESOLVED_CHANNELS_LIMIT) {
    const oldestKey = resolvedChannels.keys().next().value
    if (oldestKey !== undefined) resolvedChannels.delete(oldestKey)
  }
}

/**
 * Moves a read entry to the end, so eviction drops the least recently used one.
 * @param {string} channelId
 * @returns {ChannelInfo | null | undefined}
 */
function getResolvedChannel(channelId) {
  if (!resolvedChannels.has(channelId)) return undefined
  const info = resolvedChannels.get(channelId)
  resolvedChannels.delete(channelId)
  resolvedChannels.set(channelId, info)
  return info
}
/** @type {Map<string, { request: Promise<ChannelInfo | null>, wanted: (() => boolean)[] }>} */
const pendingChannels = new Map()
// Result lists ask for every unknown author and collaborator list they show.
// Keep those requests from competing with the page's own requests. Other callers ask for one channel and
// skip the queue, so slow result lookups cannot hold them up.
const MAX_CONCURRENT_CHANNEL_REQUESTS = 4
let activeChannelRequests = 0
/** @type {{ start: (started: boolean) => void, isWanted: () => boolean }[]} */
const queuedChannelRequests = []

/**
 * Resolves a channel id to a name and avatar without a network request, if possible.
 * @param {string} channelId
 * @param {Map<string, ChannelInfo>} subscriptionsById the `getSubscribedChannelsById` getter
 * @returns {ChannelInfo | null}
 */
export function getCachedChannelInfo(channelId, subscriptionsById) {
  const subscription = subscriptionsById.get(channelId)

  if (subscription?.name) {
    return { name: subscription.name, thumbnail: subscription.thumbnail ?? '' }
  }

  return getResolvedChannel(channelId) ?? null
}

/**
 * Remembers the name and avatar of a channel whose page loaded them, so the
 * result cards on that page don't request them again.
 * @param {string} channelId
 * @param {ChannelInfo} info
 */
export function rememberChannelInfo(channelId, info) {
  if (channelId && info.name) {
    // A page that loaded without an avatar keeps one found earlier.
    const thumbnail = info.thumbnail || resolvedChannels.get(channelId)?.thumbnail || ''
    cacheResolvedChannel(channelId, { name: info.name, thumbnail })
  }
}

/**
 * Fetches the name and avatar of a channel that isn't known locally and caches them for the session.
 * @param {string} channelId
 * @param {{ preference: string, fallback: boolean }} backendOptions
 * @param {{ throttle?: boolean, isWanted?: () => boolean }} [options] `throttle` queues result list
 *   lookups behind each other. A queued lookup that no caller wants anymore is dropped and resolves `null`.
 * @returns {Promise<ChannelInfo | null>} `null` when the channel couldn't be resolved
 */
export async function fetchChannelInfo(channelId, backendOptions, { throttle = false, isWanted = () => true } = {}) {
  const platformChannel = parsePlatformChannelPreferenceKey(channelId)
  // Another backend can find a channel that this one misses
  const lookupKey = platformChannel ? channelId : `${channelId} ${backendOptions.preference} ${backendOptions.fallback}`

  const resolved = getResolvedChannel(channelId) ?? getResolvedChannel(lookupKey)
  if (resolved !== undefined) return resolved

  const pending = pendingChannels.get(lookupKey)
  if (pending) {
    pending.wanted.push(isWanted)
    return await pending.request
  }

  // Only builds with yt-dlp open the channels of other platforms, and can request them
  if (platformChannel ? !supportsYtDlp : !checkYoutubeChannelId(channelId)) {
    return null
  }

  const resolve = platformChannel
    ? () => resolvePlatformChannelInfo(channelId, platformChannel)
    : () => resolveChannelInfo(channelId, backendOptions, lookupKey)
  const wanted = [isWanted]
  const request = throttle
    ? runChannelRequest(resolve, () => wanted.some(check => check()))
    : resolve()
  pendingChannels.set(lookupKey, { request, wanted })

  try {
    return await request
  } finally {
    pendingChannels.delete(lookupKey)
  }
}

/**
 * Runs a result list lookup in the shared queue of channel requests.
 * @template T
 * @param {() => Promise<T>} task
 * @param {() => boolean} isWanted checked before a queued task starts
 * @returns {Promise<T | null>} `null` when the task was dropped
 */
export async function runChannelRequest(task, isWanted) {
  if (activeChannelRequests < MAX_CONCURRENT_CHANNEL_REQUESTS) {
    activeChannelRequests++
  } else if (!await new Promise(resolve => queuedChannelRequests.push({ start: resolve, isWanted }))) {
    return null
  }
  try {
    return await task()
  } finally {
    releaseChannelRequestSlot()
  }
}

function releaseChannelRequestSlot() {
  // Hand the slot to the next wanted request, so no new request can take it
  // first. Lookups for results that are gone are dropped without a request.
  let next
  while ((next = queuedChannelRequests.shift())) {
    if (next.isWanted()) {
      next.start(true)
      return
    }
    next.start(false)
  }
  activeChannelRequests--
}

/**
 * @param {string} channelId
 * @param {{ preference: string, fallback: boolean }} backendOptions
 * @param {string} lookupKey remembers a channel that the backends don't have
 */
async function resolveChannelInfo(channelId, backendOptions, lookupKey) {
  try {
    const { preferredName, icon, invalidId } = await findChannelTagInfo(channelId, backendOptions)
    // The channel's page may have loaded its details in the meantime.
    if (resolvedChannels.has(channelId)) {
      return resolvedChannels.get(channelId)
    }

    if (invalidId) {
      cacheResolvedChannel(lookupKey, null)
    }
    if (invalidId || !preferredName) {
      return null
    }

    const info = { name: preferredName, thumbnail: icon ?? '' }
    cacheResolvedChannel(channelId, info)
    return info
  } catch (error) {
    console.error(`Failed to fetch the channel info for ${channelId}:`, error)
    return null
  }
}

/**
 * @param {string} key
 * @param {{ platform: string, id: string }} channel
 * @returns {Promise<ChannelInfo | null>}
 */
async function resolvePlatformChannelInfo(key, { platform, id }) {
  try {
    // The platform registry, with every platform's scraper, loads on the first lookup, so the lists
    // that look up their items' channels don't load it before they need it
    const { getPlatform } = await import('../../platforms/index')
    const channel = await getPlatform(platform).getChannel(getPlatformFetch(platform), id)
    // The channel's page may have loaded its details in the meantime.
    if (resolvedChannels.has(key)) {
      return resolvedChannels.get(key)
    }

    const info = channel && { name: channel.name, thumbnail: channel.avatar ?? '' }
    cacheResolvedChannel(key, info)
    return info
  } catch (error) {
    console.error(`Failed to fetch the channel info for ${key}:`, error)
    return null
  }
}
