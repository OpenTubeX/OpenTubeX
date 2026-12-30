export const SUBSCRIPTION_FEED_TYPES = Object.freeze(['videos', 'shorts', 'live', 'posts'])
export const MAX_INCREMENTAL_SUBSCRIPTION_FEED_ENTRIES = 5000
const CHANNEL_SETTING_KEYS = ['feedTypes', 'notificationFeedTypes', 'dailyVideoLimit', 'showMembersOnly', 'showRefreshErrors', 'trackRemovedVideos']
const BOOLEAN_CHANNEL_SETTING_KEYS = ['showMembersOnly', 'showRefreshErrors', 'trackRemovedVideos']

/**
 * @param {(key: string) => string} t
 */
export function getSubscriptionFeedTypeOptions(t) {
  return [
    { id: 'videos', label: t('Global.Videos'), icon: ['fas', 'video'] },
    { id: 'shorts', label: t('Global.Shorts'), icon: ['fas', 'clapperboard'] },
    { id: 'live', label: t('Global.Live'), icon: ['fas', 'tower-broadcast'] },
    { id: 'posts', label: t('Global.Posts'), icon: ['fas', 'message'] }
  ]
}

export const MAX_SUBSCRIPTION_DAILY_VIDEO_LIMIT = 30

/**
 * @param {{ feedTypes?: unknown, notificationFeedTypes?: unknown, dailyVideoLimit?: unknown, showMembersOnly?: unknown, showRefreshErrors?: unknown, trackRemovedVideos?: unknown }} [channel]
 */
export function normalizeSubscriptionChannelSettings(channel) {
  const dailyVideoLimit = channel?.dailyVideoLimit

  return {
    feedTypes: Array.isArray(channel?.feedTypes)
      ? SUBSCRIPTION_FEED_TYPES.filter(type => channel.feedTypes.includes(type))
      : [...SUBSCRIPTION_FEED_TYPES],
    // Like a bell, notifications stay off until enabled for the channel.
    notificationFeedTypes: Array.isArray(channel?.notificationFeedTypes)
      ? SUBSCRIPTION_FEED_TYPES.filter(type => channel.notificationFeedTypes.includes(type))
      : [],
    dailyVideoLimit: dailyVideoLimit === null ||
      (Number.isInteger(dailyVideoLimit) && dailyVideoLimit > 0)
      ? dailyVideoLimit
      : undefined,
    showMembersOnly: channel?.showMembersOnly === true,
    // Hidden errors still refresh the channel, so it returns to the feeds when it comes back.
    showRefreshErrors: channel?.showRefreshErrors !== false,
    // With removed video tracking on, every channel is tracked until it is turned off for the channel.
    trackRemovedVideos: channel?.trackRemovedVideos !== false
  }
}

/**
 * Hidden feed types are not fetched, so only shown types can notify.
 * @param {{ feedTypes: string[], notificationFeedTypes: string[] }} settings
 */
export function hasSubscriptionNotifications(settings) {
  return settings.notificationFeedTypes.some(feedType => settings.feedTypes.includes(feedType))
}

/**
 * Whether a setting is on for all, none or a `mixed` part of some channels.
 * @template T
 * @param {T[]} channels
 * @param {(channel: T) => boolean} isEnabled
 * @returns {boolean | 'mixed'}
 */
export function getSelectedState(channels, isEnabled) {
  const enabledCount = channels.filter(isEnabled).length
  if (enabledCount === 0) return false
  return enabledCount === channels.length || 'mixed'
}

/**
 * Copies saved preferences without replacing refreshed channel metadata.
 * Missing fields in the saved channel reset their corresponding overrides.
 * @param {object} channel
 * @param {object} savedChannel
 */
export function copySubscriptionChannelSettings(channel, savedChannel) {
  const updated = { ...channel }
  for (const key of [...CHANNEL_SETTING_KEYS, 'subscriptionSettingsUpdatedAt', 'subscriptionSettingsUpdatedAtByField']) {
    if (Object.hasOwn(savedChannel, key)) updated[key] = savedChannel[key]
    else delete updated[key]
  }
  return updated
}

/**
 * Accepts nonnegative millisecond timestamps whose next integer is still safe.
 * @param {unknown} timestamp
 * @returns {boolean}
 */
export function isValidSubscriptionSettingsTimestamp(timestamp) {
  return Number.isSafeInteger(timestamp) && timestamp >= 0 && timestamp < Number.MAX_SAFE_INTEGER
}

/**
 * Orders an explicit local edit after observed settings even with clock skew.
 * Rejects timestamps that cannot be safely advanced.
 * @param {object[]} subscriptions
 * @returns {number}
 */
export function getNextSubscriptionSettingsTimestamp(subscriptions) {
  const updatedAt = subscriptions.reduce((updatedAt, channel) => {
    const timestamps = [channel.subscriptionSettingsUpdatedAt, ...Object.values(channel.subscriptionSettingsUpdatedAtByField ?? {})]
    return Math.max(updatedAt, ...timestamps.filter(timestamp => timestamp !== undefined).map(timestamp => {
      if (!isValidSubscriptionSettingsTimestamp(timestamp)) throw new Error('Invalid subscription settings timestamp')
      return timestamp + 1
    }))
  }, Date.now())
  if (!isValidSubscriptionSettingsTimestamp(updatedAt)) throw new Error('Invalid subscription settings timestamp')
  return updatedAt
}

/**
 * Applies only requested preferences, preserving concurrent edits to other fields.
 * @param {object} subscription
 * @param {{ feedTypes?: string[], notificationFeedTypes?: string[], dailyVideoLimit?: number | null, showMembersOnly?: boolean, showRefreshErrors?: boolean, trackRemovedVideos?: boolean }} settings
 * @param {number} updatedAt
 * @param {boolean} [preserveNewerSettings] Keep fields edited at or after this patch.
 */
export function getChannelWithUpdatedSettings(subscription, settings, updatedAt, preserveNewerSettings = false) {
  const channel = { ...subscription }
  const fieldUpdatedAt = Object.fromEntries(CHANNEL_SETTING_KEYS.map(key => [
    key, subscription.subscriptionSettingsUpdatedAtByField?.[key] ?? subscription.subscriptionSettingsUpdatedAt ?? 0
  ]))
  for (const key of CHANNEL_SETTING_KEYS) {
    if (!Object.hasOwn(settings, key)) continue
    const isList = key === 'feedTypes' || key === 'notificationFeedTypes'
    if (isList && !Array.isArray(settings[key])) continue
    if (preserveNewerSettings && fieldUpdatedAt[key] >= updatedAt) continue
    if (isList) {
      channel[key] = [...settings[key]]
    } else if (settings[key] === undefined || (BOOLEAN_CHANNEL_SETTING_KEYS.includes(key) && typeof settings[key] !== 'boolean')) {
      delete channel[key]
    } else {
      channel[key] = settings[key]
    }
    fieldUpdatedAt[key] = updatedAt
  }
  channel.subscriptionSettingsUpdatedAtByField = fieldUpdatedAt
  channel.subscriptionSettingsUpdatedAt = preserveNewerSettings
    ? Math.max(updatedAt, subscription.subscriptionSettingsUpdatedAt ?? 0)
    : updatedAt
  return channel
}

/**
 * @param {number | null | undefined} limit
 */
export function formatSubscriptionDailyVideoLimit(limit) {
  return limit === undefined ? 'global' : limit === null ? 'unlimited' : String(limit)
}

/**
 * @param {string} value
 * @returns {number | null | undefined}
 */
export function parseSubscriptionDailyVideoLimit(value) {
  if (value === 'global') return undefined
  if (value === 'unlimited') return null

  const limit = Number(value)
  return Number.isInteger(limit) && limit > 0 ? limit : undefined
}

/**
 * @param {string[]} feedTypes
 * @param {'videos' | 'shorts' | 'live' | 'posts'} feedType
 * @param {boolean} enabled
 */
export function getUpdatedSubscriptionFeedTypes(feedTypes, feedType, enabled) {
  const updatedFeedTypes = new Set(feedTypes)

  if (enabled) updatedFeedTypes.add(feedType)
  else updatedFeedTypes.delete(feedType)

  return SUBSCRIPTION_FEED_TYPES.filter(type => updatedFeedTypes.has(type))
}

/**
 * @param {unknown} channels
 * @returns {{ id: string, name?: string, feedTypes?: string[], dailyVideoLimit?: number | null, showMembersOnly?: boolean }[]}
 */
export function getValidSubscriptionChannels(channels) {
  if (!Array.isArray(channels)) {
    return []
  }

  return channels.filter(channel => (
    typeof channel?.id === 'string' && channel.id.length > 0
  ))
}

/**
 * Subscriptions saved before feed filtering was added have no feedTypes field.
 * They keep the original behavior, with every feed enabled.
 *
 * @param {{ feedTypes?: unknown }} channel
 * @param {'videos' | 'shorts' | 'live' | 'posts'} feedType
 */
export function isSubscriptionFeedTypeEnabled(channel, feedType) {
  return !SUBSCRIPTION_FEED_TYPES.includes(feedType) ||
    !Array.isArray(channel.feedTypes) ||
    channel.feedTypes.includes(feedType)
}

/**
 * Whether the error boxes list a channel's failed refreshes of a feed. Feeds
 * turned off for the channel aren't fetched anymore, so they can't be retried,
 * and the user can hide the errors of channels they keep subscribed to anyway.
 * @param {{ feedTypes?: unknown, showRefreshErrors?: unknown }} channel
 * @param {'videos' | 'shorts' | 'live' | 'posts'} feedType
 */
export function listsSubscriptionChannelError(channel, feedType) {
  return isSubscriptionFeedTypeEnabled(channel, feedType) && normalizeSubscriptionChannelSettings(channel).showRefreshErrors
}

/**
 * @param {unknown} channels
 * @param {'videos' | 'shorts' | 'live' | 'posts'} feedType
 * @returns {{ id: string, name?: string, feedTypes?: string[] }[]}
 */
export function getSubscriptionsForFeed(channels, feedType) {
  return getValidSubscriptionChannels(channels)
    .filter(channel => isSubscriptionFeedTypeEnabled(channel, feedType))
}

/**
 * @param {object} video
 * @param {{ showMembersOnly?: boolean } | undefined} channel
 * @param {boolean} restrictedPlaybackConfigured
 */
export function isMembersOnlySubscriptionVideoVisible(
  video,
  channel,
  restrictedPlaybackConfigured
) {
  return video?.isMembersOnly !== true ||
    (restrictedPlaybackConfigured && channel?.showMembersOnly === true)
}

/**
 * @param {object[]} videos
 * @param {unknown} subscriptions
 * @param {boolean} restrictedPlaybackConfigured
 */
export function filterMembersOnlySubscriptionVideos(
  videos,
  subscriptions,
  restrictedPlaybackConfigured
) {
  if (!videos.some(video => video?.isMembersOnly === true)) return videos

  const subscriptionsById = new Map(
    getValidSubscriptionChannels(subscriptions).map(channel => [channel.id, channel])
  )

  return videos.filter(video => isMembersOnlySubscriptionVideoVisible(
    video,
    subscriptionsById.get(video?.authorId),
    restrictedPlaybackConfigured
  ))
}

/**
 * Applies the existing global total limit unless a subscription provides a
 * daily override. The input must be ordered newest first so the newest videos
 * win each limit. Kept videos that represent hidden entries receive a count
 * on a copy, leaving cached entries untouched.
 *
 * @param {object[]} videos
 * @param {unknown} subscriptions
 * @param {number | null} globalLimit
 * @param {string} currentVideoId
 * @returns {object[]}
 */
export function applySubscriptionVideoLimit(
  videos,
  subscriptions,
  globalLimit,
  currentVideoId = ''
) {
  const validSubscriptions = getValidSubscriptionChannels(subscriptions)
  if (globalLimit === null && !validSubscriptions.some(subscription => (
    Number.isInteger(subscription.dailyVideoLimit) && subscription.dailyVideoLimit > 0
  ))) return videos

  const subscriptionsById = new Map(validSubscriptions.map(channel => [channel.id, channel]))

  return limitVideosByGroup(videos, (video) => {
    if (!video?.videoId || !video.authorId || video.videoId === currentVideoId) return []

    return getLimitedChannelIds(video, subscriptionsById).flatMap((channelId) => {
      const dailyLimit = subscriptionsById.get(channelId)?.dailyVideoLimit
      if (Number.isInteger(dailyLimit) && dailyLimit > 0) {
        return [{ group: `${channelId}\0${getLocalPublicationDay(video)}`, limit: dailyLimit }]
      }
      return dailyLimit === null || globalLimit === null ? [] : [{ group: channelId, limit: globalLimit }]
    })
  })
}

/**
 * Keeps the first videos of each group, up to its limit. The first one kept of
 * a group counts the hidden ones, on a copy that leaves cached entries untouched.
 * @template T
 * @param {T[]} videos
 * @param {(video: T) => { group: string, limit: number }[]} getGroups the
 * groups the video counts toward, none for those that always show
 * @returns {(T & { subscriptionHiddenVideoCount?: number })[]}
 */
export function limitVideosByGroup(videos, getGroups) {
  const counts = new Map()
  const firstKeptIndexByGroup = new Map()
  const hiddenCountsByKeptIndex = new Map()
  const keptVideos = []

  for (const video of videos) {
    const groups = getGroups(video).map(({ group, limit }) => ({ group, limit, count: counts.get(group) ?? 0 }))

    const fullGroup = groups.find(({ count, limit }) => count >= limit)
    if (fullGroup === undefined) {
      const keptIndex = keptVideos.length
      for (const { group, count } of groups) {
        if (count === 0) firstKeptIndexByGroup.set(group, keptIndex)
        counts.set(group, count + 1)
      }
      keptVideos.push(video)
      continue
    }

    const firstKeptIndex = firstKeptIndexByGroup.get(fullGroup.group)
    if (firstKeptIndex !== undefined) {
      hiddenCountsByKeptIndex.set(
        firstKeptIndex,
        (hiddenCountsByKeptIndex.get(firstKeptIndex) ?? 0) + 1
      )
    }
  }

  if (hiddenCountsByKeptIndex.size === 0) return keptVideos

  return keptVideos.map((video, index) => {
    const hiddenCount = hiddenCountsByKeptIndex.get(index)
    return hiddenCount === undefined
      ? video
      : { ...video, subscriptionHiddenVideoCount: hiddenCount }
  })
}

/**
 * Videos with several channels carry the names of the subscribed ones, so they
 * count toward each of their limits. A collaboration without a subscribed
 * channel counts toward its uploader.
 * @param {object} video
 * @param {Map<string, object>} subscriptionsById
 * @returns {string[]}
 */
function getLimitedChannelIds(video, subscriptionsById) {
  const channelIds = new Set(video.isCollaboration === true ? [] : [video.authorId])
  if (Array.isArray(video.collaborators)) {
    for (const collaborator of video.collaborators) {
      if (subscriptionsById.has(collaborator?.id)) channelIds.add(collaborator.id)
    }
  }
  return channelIds.size > 0 ? [...channelIds] : [video.authorId]
}

/**
 * @param {object} video
 */
export function getLocalPublicationDay(video) {
  const timestamp = video.published ?? video.publishedTime
  const date = new Date(timestamp)

  if (!Number.isFinite(date.getTime())) return 'unknown'

  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
}
