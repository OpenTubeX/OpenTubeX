// @ts-check
// Lists that belong to settings: what is hidden from lists, the channels that
// SponsorBlock skips, and the settings that single channels have. Like
// DistractionSettings.vue, ChannelSettings.vue and SubscriptionChannelSettings.vue.
import { computed, ref, shallowRef, watch } from 'vue'
import { getWatchedCommentTarget, isOwnWatchedComment, isPostWatchedComment } from '../../commentReplyTracking.js'
import { getPlatform } from '../../platforms/index.js'
import { getPlatformChannelKey, getPlatformChannelRoute, getPlatformName, parsePlatformChannelKey, PLATFORM_ICONS } from '../../platforms/routes.js'
import {
  CHANNEL_PREFERENCE_TYPES, fetchChannelInfo, getAudioTrackName, getCachedChannelInfo, parseChannelPreferences,
  rememberChannelInfo, removeChannelPreference, saveChannelPreference, updateChannelPreferences,
} from '../../renderer/helpers/channel-preferences.js'
import { checkYoutubeChannelId, findChannelTagInfo, resolveChannelId } from '../../renderer/helpers/channels.js'
import { getWatchedComments, unwatchComment, watchedComments } from '../../renderer/helpers/commentReplyNotifications.js'
import { YOUTUBE_CONTENT_LANGUAGES } from '../../renderer/helpers/content-language'
import { findEnabledPlatformChannel } from '../../renderer/helpers/enabledPlatforms'
import { getHiddenPlatformChannelName, getHiddenPlatformChannelTag } from '../../renderer/helpers/hiddenPlatformChannels.js'
import { CHANNEL_SEARCH_FIELDS, filterBySearch } from '../../renderer/helpers/localSearch.js'
import { getPlatformChannelPreferenceKey } from '../../renderer/helpers/platformChannelPreferenceKey.js'
import { findFollowedChannel, getFollowedChannels } from '../../renderer/helpers/platformFeed'
import { getPlatformFetch } from '../../renderer/helpers/platformFetch'
import { getAutoQualityFallback, playbackEngineSupportsAutoQuality } from '../../renderer/helpers/player/autoQuality.js'
import { ORIGINAL_AUDIO } from '../../renderer/helpers/player/defaultAudioTrack.js'
import { DEFAULT_VOLUME_BOOST } from '../../renderer/helpers/player/volumeBoost.js'
import { startProgressBarOperation } from '../../renderer/helpers/progressBar.js'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../renderer/helpers/restricted-playback.js'
import { parseSpeedByChannelValues, resolveSpeedByChannelValues } from '../../renderer/helpers/speed-by-channel-import.js'
import { normalizeSubscriptionChannelSettings, SUBSCRIPTION_FEED_TYPES } from '../../renderer/helpers/subscription-channels.js'
import store from '../../renderer/store/index'
import { getMediumVideoThumbnailUrl, getRelativeTimeFromDate } from '../../renderer/helpers/utils'
import { isYouTubeHostname } from '../../youTubeHostname.js'
import { followNotifications } from '../actions/subscriptions.js'
import { routeText } from '../format/routes.js'
import { readPickedText } from './settingsFiles.js'
import { saveSetting } from './settingsSave.js'
import { iconName, locale, t, toastDone, toastError } from './settingsText.js'

const backendOptions = () => ({ preference: store.getters.getBackendPreference, fallback: store.getters.getBackendFallback })
const nameCollator = () => new Intl.Collator([locale(), 'en'], { sensitivity: 'base' })

function toastNotSaved() {
  toastError(t('Channel.Failed to save subscription settings'))
}

// --- Hidden channels, videos and words, and the channels that SponsorBlock skips

/** @typedef {{ name: string, preferredName?: string, icon?: string, iconHref?: string, invalid?: boolean }} ChannelTag */

/** Whether names of hidden channels are being looked up, during which none can be added. */
const lookingUpChannels = ref(false)

/** @returns {string[]} */
function excludedChannelIds() {
  const ids = store.getters.getSponsorBlockChannelWhitelist
  return Array.isArray(ids) ? ids : []
}

/**
 * SponsorBlock only covers YouTube. Imported settings can name channels of other
 * platforms, whose servers must not be asked for them.
 */
const youTubeExcludedIds = () => excludedChannelIds().filter(checkYoutubeChannelId)

const TAG_LISTS = {
  channelsHidden: {
    /** @returns {ChannelTag[]} */
    read: () => store.getters.getChannelsHiddenParsed,
    /** @param {ChannelTag} tag */
    add: tag => saveSetting('channelsHidden', (/** @type {string} */ saved) => JSON.stringify([
      ...JSON.parse(saved).filter((/** @type {any} */ channel) => tagName(channel) !== tag.name), tag,
    ])),
    /** @param {string} name */
    remove: name => saveSetting('channelsHidden', (/** @type {string} */ saved) => JSON.stringify(
      JSON.parse(saved).filter((/** @type {any} */ channel) => tagName(channel) !== name))),
  },
  videosHidden: {
    /** @returns {ChannelTag[]} */
    read: () => store.getters.getVideosHiddenParsed.map((/** @type {any} */ { videoId, title }) => ({ name: videoId, preferredName: title ?? '' })),
    add: null,
    /** @param {string} name */
    remove: name => saveSetting('videosHidden', (/** @type {string} */ saved) => JSON.stringify(
      JSON.parse(saved).filter((/** @type {any} */ video) => video?.videoId !== name))),
  },
  forbiddenTitles: {
    /** @returns {ChannelTag[]} */
    read: () => JSON.parse(store.getters.getForbiddenTitles).map((/** @type {string} */ name) => ({ name })),
    /** @param {ChannelTag} tag */
    add: tag => saveSetting('forbiddenTitles', JSON.stringify([...JSON.parse(store.getters.getForbiddenTitles), tag.name])),
    /** @param {string} name */
    remove: name => saveSetting('forbiddenTitles', JSON.stringify(
      JSON.parse(store.getters.getForbiddenTitles).filter((/** @type {string} */ title) => title !== name))),
  },
  sponsorBlockChannelWhitelist: {
    // Only the IDs are saved. The names are looked up while the list shows.
    /** @returns {ChannelTag[]} */
    read: () => excludedChannelIds().map(name => {
      const channel = checkYoutubeChannelId(name) ? knownChannel(name) : null
      return { name, preferredName: channel?.name, icon: channel?.thumbnail }
    }),
    /** @param {ChannelTag} tag */
    add: tag => {
      rememberChannelInfo(tag.name, { name: tag.preferredName ?? '', thumbnail: tag.icon ?? '' })
      return saveSetting('sponsorBlockChannelWhitelist', [...excludedChannelIds(), tag.name])
    },
    /** @param {string} name */
    remove: name => saveSetting('sponsorBlockChannelWhitelist', excludedChannelIds().filter(id => id !== name)),
  },
}
/** @typedef {keyof typeof TAG_LISTS} TagList */

/** Older versions saved channels as their ID alone. @param {any} tag */
const tagName = tag => typeof tag === 'string' ? tag : tag?.name

/**
 * A channel of another site, which is kept under the name of the site.
 * @param {string} text
 */
function findPlatformAddress(text) {
  const url = URL.parse(text)
  // PeerTube's channel paths also appear on YouTube.
  return url === null || isYouTubeHostname(url.hostname) ? null : findEnabledPlatformChannel(text)
}

/**
 * @param {string} text an ID, a handle or an address
 * @param {boolean} allowPlatforms
 * @returns {Promise<{ name: string, tag: () => Promise<ChannelTag | null> } | null>} null when it names no channel
 */
async function findChannel(text, allowPlatforms) {
  const platformChannel = allowPlatforms ? findPlatformAddress(text) : null
  if (platformChannel) {
    return {
      name: getHiddenPlatformChannelName(platformChannel),
      tag: async () => {
        const channel = await getPlatform(platformChannel.platform)?.getChannel(getPlatformFetch(platformChannel.platform), platformChannel.id)
        return channel ? getHiddenPlatformChannelTag({ ...channel, platform: platformChannel.platform }) : null
      },
    }
  }
  const id = text.split('/').findLast(part => part !== '') ?? ''
  if (!checkYoutubeChannelId(id)) return null
  return {
    name: id,
    tag: async () => {
      const { preferredName, icon, iconHref, invalidId, err } = /** @type {any} */ (await findChannelTagInfo(id, backendOptions()))
      if (err) throw err
      return invalidId ? { name: id, invalid: true } : { name: id, preferredName, icon, iconHref }
    },
  }
}

/** Looks up the names of hidden channels that were saved without one. */
async function nameHiddenChannels() {
  if (lookingUpChannels.value) return
  const unnamed = TAG_LISTS.channelsHidden.read()
    .filter(tag => !tag.invalid && (tag.preferredName === '' || !tag.icon) && checkYoutubeChannelId(tag.name))
  if (unnamed.length === 0) return
  lookingUpChannels.value = true
  try {
    for (const { name } of unnamed) {
      const { preferredName, icon, iconHref, invalidId, err } = /** @type {any} */ (await findChannelTagInfo(name, backendOptions()))
      // Keeps what is saved, such as a name without an avatar.
      if (err) continue
      const info = invalidId ? { name, invalid: true } : { name, preferredName, icon, iconHref }
      // Patches the saved list, which sync may have changed during the lookup.
      await store.dispatch('updateChannelsHidden', (/** @type {string} */ saved) => JSON.stringify(
        JSON.parse(saved).map((/** @type {any} */ channel) => tagName(channel) === name ? info : channel)))
    }
  } finally {
    lookingUpChannels.value = false
  }
}

/**
 * Looks up the names of channels that the user neither subscribed to nor follows,
 * also of those that arrive while their list is open.
 * @param {() => string[]} ids
 * @param {AbortSignal} signal aborted when the list closes
 * @returns {Promise<void>}
 */
function nameChannels(ids, signal) {
  /** Channels that are not found are not asked for again. @type {Set<string>} */
  const asked = new Set()
  return new Promise(resolve => {
    let wanted = /** @type {ReadonlySet<string>} */ (new Set())
    // Channels that lose their subscription or follow meanwhile need a loaded name too.
    const stop = watch(() => /** @type {const} */ ([ids(), store.getters.getSubscribedChannelsById, store.getters.getFollowedChannels]), ([current]) => {
      wanted = new Set(current)
      for (const id of current) {
        if (asked.has(id) || knownChannel(id) !== null) continue
        asked.add(id)
        fetchChannelInfo(id, backendOptions(), { throttle: true, isWanted: () => !signal.aborted && wanted.has(id) })
          .then(channel => { if (channel !== null) loadedChannels.value = new Map(loadedChannels.value).set(id, channel) })
          .catch(error => console.error('Could not look up the name of a channel', error))
      }
    }, { immediate: true })
    signal.addEventListener('abort', () => {
      stop()
      resolve()
    }, { once: true })
  })
}

// --- Playback settings of single channels

/** Android has no volume of its own to remember, besides what raises it above that of the device. */
export const PREFERENCES = CHANNEL_PREFERENCE_TYPES.filter(({ type }) => type !== 'volume')
const PREFERENCE_ICONS = { playbackSpeed: 'gauge', videoQuality: 'photo-film', audioTrack: 'headphones', subtitlesState: 'closed-captioning', volumeBoost: 'volume-boost' }
/** Without the player's volume boost there is nothing to remember, but saved ones can still be removed. */
const offeredPreferences = () => PREFERENCES.filter(({ type }) => type !== 'volumeBoost' || store.getters.getShowVolumeBoostToggle)
const NUMERIC_PREFERENCES = new Set(['playbackSpeed', 'volumeBoost'])
const RESOLUTIONS = ['2160', '1440', '1080', '720', '480', '360', '240', '144']

/** Channels whose names had to be loaded. */
const loadedChannels = shallowRef(/** @type {ReadonlyMap<string, { name: string, thumbnail: string }>} */ (new Map()))

/** @param {string} type */
const preferenceLabel = type => ({
  playbackSpeed: t('Settings.Player Settings.Playback Speed'),
  videoQuality: t('Settings.Channel Settings.Video Quality'),
  audioTrack: t('Settings.Channel Settings.Audio Track'),
  subtitlesState: t('Settings.Channel Settings.Subtitles Enabled'),
  volumeBoost: t('Video.Player.Volume Boost.Volume Boost'),
})[type] ?? type

/**
 * Auto quality is broken with SABR, so YouTube channels only offer it unless
 * every video's streams use it. Other platforms play without SABR.
 * @param {string} key
 */
const offersAutoQuality = key => parsePlatformChannelKey(key) !== null ||
  playbackEngineSupportsAutoQuality(store.getters.getVideoPlaybackEngine, store.getters.getBuiltInStreams)

/** @param {string} key */
function platformOf(key) {
  const channel = parsePlatformChannelKey(key)
  if (!channel) return null
  return { name: getPlatformName(channel.platform) ?? channel.platform, icon: iconName(PLATFORM_ICONS[channel.platform]) ?? 'globe' }
}

/** @param {string} key */
function channelRoute(key) {
  if (store.getters.getDisableChannelLinks) return null
  const channel = parsePlatformChannelKey(key)
  return channel ? routeText(getPlatformChannelRoute(channel.platform, channel.id)) : `/channel/${key}`
}

/** The name and avatar of a channel, if they are known without a request. @param {string} key */
function knownChannel(key) {
  const channel = parsePlatformChannelKey(key)
  const followed = channel && findFollowedChannel(channel.platform, channel.id)
  if (followed) return { name: followed.name, thumbnail: followed.avatar ?? '' }
  return getCachedChannelInfo(key, store.getters.getSubscribedChannelsById) ?? loadedChannels.value.get(key) ?? null
}

/** The playback settings of the channels that have any, by channel and type. */
function savedPreferences() {
  /** @type {Map<string, Map<string, any>>} */
  const values = new Map()
  for (const { type, valuesKey } of PREFERENCES) {
    for (const [key, value] of Object.entries(parseChannelPreferences(store.state.settings[valuesKey], valuesKey))) {
      if (!values.has(key)) values.set(key, new Map())
      // Playback uses the same quality for channels that still have Auto while it is unavailable.
      values.get(key)?.set(type, type === 'videoQuality' && String(value) === 'auto' && !offersAutoQuality(key) ? getAutoQualityFallback() : value)
    }
  }
  return values
}

/** @returns {{ id: string, name: string, thumbnail: string, handle: string | null, values: Map<string, any> }[]} */
function savedChannels() {
  const collator = nameCollator()
  return Array.from(savedPreferences(), ([id, channelValues]) => {
    const channel = knownChannel(id)
    return {
      id,
      name: channel?.name || parsePlatformChannelKey(id)?.id || id,
      thumbnail: channel?.thumbnail ?? '',
      handle: store.getters.getSubscribedChannelsById.get(id)?.handle ?? null,
      values: channelValues,
    }
  }).sort((a, b) => collator.compare(a.name, b.name))
}

/** @param {string} id @param {string} type */
function defaultPreference(id, type) {
  switch (type) {
    case 'playbackSpeed': return store.getters.getDefaultPlayback
    case 'videoQuality': {
      const quality = store.getters.getDefaultQuality
      return quality === 'auto' && !offersAutoQuality(id) ? getAutoQualityFallback() : quality
    }
    case 'audioTrack': return ORIGINAL_AUDIO
    case 'volumeBoost': return DEFAULT_VOLUME_BOOST
    default: return store.getters.getEnableSubtitlesByDefault
  }
}

// --- Subscription settings of single channels

/** Edits that are not saved yet, by profile and channel. They show at once and are saved in order. */
const unsavedEdits = shallowRef(/** @type {ReadonlyMap<string, any>} */ (new Map()))
/** @type {Map<string, number>} */
const latestEdits = new Map()
let editCount = 0
let saving = Promise.resolve()

const rootProfile = () => store.getters.getSubscriptionRootProfile

/** @param {any} channel */
const subscriptionSettings = channel => unsavedEdits.value.get(`${rootProfile()._id}\0${channel.id}`) ?? normalizeSubscriptionChannelSettings(channel)

/** @param {{ channelId: string, settings: any }[]} updates */
function saveSubscriptionSettings(updates) {
  if (updates.length === 0) return
  const sequence = ++editCount
  // A profile switch before the queued save runs doesn't move it.
  const profileId = rootProfile()._id
  const byId = new Map(rootProfile().subscriptions.map((/** @type {any} */ channel) => [channel.id, channel]))
  const edits = new Map(unsavedEdits.value)
  for (const { channelId, settings } of updates) {
    const key = `${profileId}\0${channelId}`
    edits.set(key, { ...subscriptionSettings(byId.get(channelId) ?? { id: channelId }), ...settings })
    latestEdits.set(key, sequence)
  }
  unsavedEdits.value = edits
  saving = saving.then(async () => {
    let saved = false
    try {
      saved = updates.length === 1
        ? await store.dispatch('updateChannelSettings', { ...updates[0], profileId })
        : await store.dispatch('batchUpdateChannelSettings', { updates, profileId })
    } catch (error) {
      console.error(error)
    }
    const remaining = new Map(unsavedEdits.value)
    for (const { channelId } of updates) {
      const key = `${profileId}\0${channelId}`
      if (latestEdits.get(key) !== sequence) continue
      remaining.delete(key)
      latestEdits.delete(key)
    }
    unsavedEdits.value = remaining
    if (!saved) toastNotSaved()
  })
}

/** Sorted once for all lists of settings by channel, as each change of a setting reads them again. */
export const subscriptionsByName = computed(() => {
  const collator = nameCollator()
  return /** @type {any[]} */ ([...rootProfile()?.subscriptions ?? []]).sort((a, b) => collator.compare(a.name || a.id, b.name || b.id))
})

/** The subscriptions, and the followed channels on other platforms, which `followed` holds. */
const channelsWithSettings = computed(() => {
  const collator = nameCollator()
  const followed = getFollowedChannels().map(channel => ({
    id: getPlatformChannelKey(channel), name: channel.name, thumbnail: channel.avatar, followed: channel,
  }))
  return followed.length === 0
    ? subscriptionsByName.value
    : [...subscriptionsByName.value, ...followed].sort((a, b) => collator.compare(a.name || a.id, b.name || b.id))
})

/** @param {{ query?: string, limit?: number }} input */
function subscriptionChannels({ query = '', limit = 24 }) {
  const subscriptions = channelsWithSettings.value
  const shown = filterBySearch(subscriptions, query, CHANNEL_SEARCH_FIELDS, { locale: locale() })
  return {
    count: subscriptions.length,
    shownIds: shown.map((/** @type {any} */ { id }) => id),
    showsNotifications: store.getters.getNotificationMode !== 'off',
    showsMembersOnly: hasConfiguredRestrictedPlaybackAuthentication(store.getters),
    channels: shown.slice(0, limit).map((/** @type {any} */ channel) => ({
      name: channel.name || channel.id,
      thumbnail: channel.thumbnail ?? '',
      ...subscriptionPreferences(channel),
    })),
  }
}

/** @param {any} channel */
function subscriptionPreferences(channel) {
  if (channel.followed) {
    return {
      id: channel.id,
      platform: platformOf(channel.id),
      notifications: followNotifications([channel.followed]),
      limit: limitOf(channel.followed.dailyVideoLimit),
      hidesRefreshErrors: channel.followed.showRefreshErrors === false,
    }
  }
  const settings = subscriptionSettings(channel)
  return {
    id: channel.id,
    feedTypes: settings.feedTypes,
    notificationFeedTypes: settings.notificationFeedTypes,
    limit: limitOf(settings.dailyVideoLimit),
    showMembersOnly: settings.showMembersOnly === true,
    hidesRefreshErrors: settings.showRefreshErrors === false,
  }
}

/** JSON knows no `undefined`, which stands for the global setting here. @param {number | null | undefined} limit */
const limitOf = limit => limit === undefined ? 'global' : limit === null ? 'unlimited' : limit

export const settingListSlices = {
  /** @param {{ list: TagList }} input */
  'settings.tags': ({ list }) => ({
    busy: list === 'channelsHidden' && lookingUpChannels.value,
    tags: TAG_LISTS[list].read().map(tag => ({
      name: tagName(tag), label: tag.preferredName || tagName(tag), icon: tag.icon ?? '', route: tag.icon && checkYoutubeChannelId(tagName(tag)) ? `/channel/${tagName(tag)}` : null, invalid: tag.invalid === true,
    })),
  }),
  /** The channels that have playback settings of their own. @param {{ query?: string, limit?: number }} input */
  'settings.savedChannels': ({ query = '', limit = 24 }) => {
    const channels = savedChannels()
    const shown = filterBySearch(channels, query, CHANNEL_SEARCH_FIELDS, { locale: locale() })
    return {
      count: channels.length,
      shownCount: shown.length,
      channels: shown.slice(0, limit).map((/** @type {ReturnType<typeof savedChannels>[number]} */ { values, ...channel }) => ({
        ...channel,
        platform: platformOf(channel.id),
        route: channelRoute(channel.id),
        offersAutoQuality: offersAutoQuality(channel.id),
        preferences: PREFERENCES.filter(({ type }) => values.has(type)).map(({ type }) => ({
          type,
          label: preferenceLabel(type),
          icon: PREFERENCE_ICONS[/** @type {keyof typeof PREFERENCE_ICONS} */ (type)],
          value: type === 'subtitlesState' ? values.get(type) === true : NUMERIC_PREFERENCES.has(type) ? Number(values.get(type)) : String(values.get(type)),
        })),
        missing: offeredPreferences().filter(({ type }) => !values.has(type)).map(({ type }) => ({
          type, label: preferenceLabel(type), icon: PREFERENCE_ICONS[/** @type {keyof typeof PREFERENCE_ICONS} */ (type)],
        })),
      })),
    }
  },
  /** Subscribed and followed channels without playback settings. @param {{ query?: string, limit?: number }} input */
  'settings.channelsWithoutPreferences': ({ query = '', limit = 50 }) => {
    const saved = savedPreferences()
    const collator = nameCollator()
    const channels = [
      ...Array.from(/** @type {Map<string, any>} */ (store.getters.getSubscribedChannelsById), ([id, channel]) => ({
        id, name: channel.name || id, thumbnail: channel.thumbnail ?? '', handle: channel.handle ?? null, platform: null,
      })),
      ...getFollowedChannels().map(channel => ({
        id: getPlatformChannelPreferenceKey(channel),
        name: channel.name,
        thumbnail: channel.avatar ?? '',
        handle: null,
        platform: platformOf(getPlatformChannelPreferenceKey(channel)),
      })),
    ].filter(({ id }) => !saved.has(id)).sort((a, b) => collator.compare(a.name, b.name))
    const shown = filterBySearch(channels, query, CHANNEL_SEARCH_FIELDS, { locale: locale() })
    return { count: channels.length, shownCount: shown.length, channels: shown.slice(0, limit) }
  },
  'settings.subscriptionChannels': subscriptionChannels,
  /** Those of every channel, as a selection can have more than the list shows. */
  'settings.subscriptionPreferences': () => channelsWithSettings.value.map(subscriptionPreferences),
  /** The comments whose replies are watched, the latest first. */
  'settings.watchedComments': () => [...watchedComments.value].sort((/** @type {any} */ a, /** @type {any} */ b) => b.postedAt - a.postedAt)
    .map((/** @type {any} */ thread) => {
      const { path, query } = /** @type {any} */ (getWatchedCommentTarget(thread))
      const parameters = new URLSearchParams(query).toString()
      return {
        videoId: thread.videoId,
        threadId: thread.threadId,
        channelId: thread.channelId,
        isPost: isPostWatchedComment(thread),
        author: isOwnWatchedComment(thread) ? '' : thread.handle ?? '',
        text: thread.text || t('Settings.General Settings.Your Comment'),
        title: thread.videoTitle ?? '',
        time: getRelativeTimeFromDate(thread.postedAt, true, true),
        thumbnail: isPostWatchedComment(thread) ? '' : getMediumVideoThumbnailUrl(thread.videoId, store.getters) ?? '',
        route: parameters === '' ? path : `${path}?${parameters}`,
      }
    }),
}

export const settingListsApi = {
  /**
   * Adds what the user typed to a list. Resolves to whether it was added; a toast tells why it was not. Fails when it could not be saved.
   * @param {{ list: TagList, text: string, minLength?: number }} input
   */
  'settings.addTag': async ({ list, text, minLength = 1 }) => {
    const { read, add } = TAG_LISTS[list]
    const name = text.trim()
    if (add === null) return false
    if (list === 'forbiddenTitles') {
      if (name.length < minLength) {
        toastError(t('Trimmed input must be at least N characters long', { length: minLength }, minLength))
        return false
      }
      if (read().some(tag => tag.name === name)) {
        toastError(t('Tag already exists', { tagName: name }))
        return false
      }
      await add({ name })
      return true
    }
    const channel = await findChannel(name, list === 'channelsHidden')
    if (!channel) {
      toastError(t('Settings.Distraction Free Settings.Hide Channels Invalid'))
      return false
    }
    if (read().some(tag => tagName(tag) === channel.name)) {
      toastError(t('Settings.Distraction Free Settings.Hide Channels Already Exists'))
      return false
    }
    let tag
    try {
      tag = await channel.tag()
    } catch (error) {
      console.error('Could not look up the channel', error)
      toastError(t('Settings.Distraction Free Settings.Hide Channels API Error'))
      return false
    }
    if (tag === null) {
      toastError(t('Settings.Distraction Free Settings.Hide Channels Invalid'))
      return false
    }
    await add(tag)
    return true
  },
  /** @param {{ list: TagList, name: string }} input */
  'settings.removeTag': ({ list, name }) => TAG_LISTS[list].remove(name),
  /** Loads the names that a list was saved without. @param {{ list: TagList }} input @param {{ signal: AbortSignal }} context */
  'settings.nameTags': ({ list }, { signal }) => list === 'channelsHidden'
    ? nameHiddenChannels()
    : list === 'sponsorBlockChannelWhitelist' ? nameChannels(youTubeExcludedIds, signal) : undefined,
  /** Loads missing names while the list of saved channels is open. @param {unknown} _input @param {{ signal: AbortSignal }} context */
  'settings.loadChannelNames': (_input, { signal }) => nameChannels(() => [...savedPreferences().keys()], signal),
  /** What a channel's quality and audio track can be. */
  'settings.channelPreferenceOptions': () => {
    const collator = nameCollator()
    const saved = Object.values(parseChannelPreferences(store.state.settings.channelAudioTracks, 'channelAudioTracks')).map(String)
    // Saved languages that YouTube's list lacks, such as `de-DE`, stay selectable.
    const languages = [...new Set([...YOUTUBE_CONTENT_LANGUAGES, ...saved.filter(value => value !== ORIGINAL_AUDIO)])]
      .map(value => ({ value, label: getAudioTrackName(value, t) })).sort((a, b) => collator.compare(a.label, b.label))
    return {
      audioTracks: [{ value: ORIGINAL_AUDIO, label: getAudioTrackName(ORIGINAL_AUDIO, t) }, ...languages],
      qualities: [
        ...RESOLUTIONS.map(value => ({ value, label: value === '2160' ? t('Settings.Player Settings.Default Quality.4k') : `${value}p` })),
        { value: 'auto', label: t('Settings.Player Settings.Default Quality.Auto') },
      ],
    }
  },
  /** Without a value, the channel starts with the general setting's. @param {{ channel: string, type: string, value?: any }} input */
  'settings.saveChannelPreference': async ({ channel, type, value }) => {
    if (!await saveChannelPreference(store, channel, type, value ?? defaultPreference(channel, type))) toastNotSaved()
  },
  /** @param {{ channel: string, type?: string }} input all of them without a type */
  'settings.removeChannelPreference': async ({ channel, type }) => {
    // Also the synced ones that this device does not show
    const removed = await Promise.all(CHANNEL_PREFERENCE_TYPES.filter(preference => type === undefined || preference.type === type)
      .map(preference => removeChannelPreference(store, channel, preference.type)))
    if (!removed.every(Boolean)) toastNotSaved()
  },
  /**
   * Saves the general settings for a channel, to change them there. Which audio
   * track plays depends on the video, and the volume boost can be the one of
   * the tab, so they are left out.
   * @param {{ channel: string }} input
   */
  'settings.addSavedChannel': async ({ channel }) => {
    const added = PREFERENCES.filter(({ type }) => type !== 'audioTrack' && type !== 'volumeBoost').map(({ type }) => ({ type, value: defaultPreference(channel, type) }))
    const saved = await Promise.all(added.map(({ type, value }) => saveChannelPreference(store, channel, type, value).catch(() => false)))
    if (saved.every(Boolean)) return true
    // Removes what was saved, unless it changed meanwhile.
    await Promise.all(added.filter((_, index) => saved[index])
      .map(({ type, value }) => removeChannelPreference(store, channel, type, current => current === value).catch(() => false)))
    toastNotSaved()
    return false
  },
  /** Reads the export of the userscript "Youtube Speed By Channel". @param {{ uri: string }} input */
  'settings.importChannelSpeeds': async ({ uri }) => {
    const content = await readPickedText(uri)
    if (content === null) return
    /** @type {any[]} */
    let entries = []
    try {
      entries = parseSpeedByChannelValues(JSON.parse(content))
    } catch (error) {
      console.error('Unable to parse the playback speeds', error)
    }
    if (entries.length === 0) {
      toastError(t('Settings.Data Settings.Invalid channel playback speeds file'))
      return
    }
    const progress = startProgressBarOperation(store, { icon: ['fas', 'arrows-rotate'], message: '', percentage: 0 })
    try {
      const { speeds, notFound } = await resolveSpeedByChannelValues(entries, {
        subscriptions: rootProfile().subscriptions,
        resolveHandle: (/** @type {string} */ handle) => resolveChannelId(`https://www.youtube.com/${handle}`, backendOptions()),
        onProgress: (/** @type {number} */ resolved, /** @type {number} */ total) => progress.update({ percentage: resolved / total * 100 }),
      })
      const count = Object.keys(speeds).length
      if (count > 0) {
        const saved = await updateChannelPreferences(store, 'playbackSpeed', values => {
          Object.assign(values, speeds)
          return true
        })
        if (saved) toastDone(t('Settings.Data Settings.Channel playback speeds imported', { count }, count), 'gauge')
        else toastNotSaved()
      }
      if (notFound.length > 0) toastError(t('Settings.Data Settings.Channels not found', { count: notFound.length }, notFound.length))
    } finally {
      progress.finish()
    }
  },
  /**
   * Changes how channels show in the subscription feed. A list adds or removes
   * one type for each channel, so that the others stay as they are.
   * @param {{ channels: string[], feedType?: string, notifies?: boolean, enabled?: boolean, limit?: number | 'global' | 'unlimited', showMembersOnly?: boolean, showRefreshErrors?: boolean }} input
   */
  'settings.updateSubscriptionChannels': ({ channels, feedType, notifies, enabled, limit, showMembersOnly, showRefreshErrors }) => {
    const byId = new Map(rootProfile().subscriptions.map((/** @type {any} */ channel) => [channel.id, channel]))
    saveSubscriptionSettings(channels.filter(id => byId.has(id)).flatMap(channelId => {
      const current = subscriptionSettings(byId.get(channelId))
      /** @type {Record<string, any>} */
      const settings = {}
      if (feedType !== undefined) {
        // Only types that the feed shows can notify.
        if (notifies && !current.feedTypes.includes(feedType)) return []
        const key = notifies ? 'notificationFeedTypes' : 'feedTypes'
        if (current[key].includes(feedType) === enabled) return []
        settings[key] = SUBSCRIPTION_FEED_TYPES.filter(type => type === feedType ? enabled : current[key].includes(type))
      }
      if (limit !== undefined) settings.dailyVideoLimit = limit === 'global' ? undefined : limit === 'unlimited' ? null : limit
      if (showMembersOnly !== undefined) settings.showMembersOnly = showMembersOnly
      if (showRefreshErrors !== undefined) settings.showRefreshErrors = showRefreshErrors
      return [{ channelId, settings }]
    }))
  },
  /** Reads the watched comments, which the slice of the same name then shows. */
  'settings.loadWatchedComments': async () => { await getWatchedComments() },
  /** @param {{ videoId: string, threadId: string, channelId: string }} thread */
  'settings.stopWatchingComment': thread => unwatchComment(thread),
}
