// @ts-check
// Subscriptions of YouTube channels, and follows of channels on other sites:
// their buttons, settings and notifications.
import { reactive } from 'vue'
import { platformNotificationsAvailable, usePlatformFollowSettings } from '../../renderer/composables/usePlatformFollowSettings'
import { useSubscriptionChannelSettings } from '../../renderer/composables/useSubscriptionChannelSettings'
import store from '../../renderer/store/index'
import { getPlatformChannelKey, PLATFORM_ICONS, PLATFORM_METADATA } from '../../platforms/routes.js'
import { offerGroupsForFollowed } from '../../renderer/helpers/addToGroupToast'
import { isProfileSubscribed, subscribeToChannel, unsubscribeFromChannel, unsubscribeFromChannels } from '../../renderer/helpers/channel-subscriptions'
import { confirmUnsubscription } from '../../renderer/helpers/contextMenuPrompts'
import {
  findFollowedChannel,
  followPlatformChannel,
  getFollowedChannels,
  getMainNotificationType,
  getPlatformChannelNotifications,
  unfollowPlatformChannel,
  updatePlatformChannelNotifications,
} from '../../renderer/helpers/platformFeed'
import { translateProfileName } from '../../renderer/helpers/profileSwitching'
import {
  getSubscriptionFeedTypeOptions,
  hasSubscriptionNotifications,
  MAX_SUBSCRIPTION_DAILY_VIDEO_LIMIT,
  normalizeSubscriptionChannelSettings,
} from '../../renderer/helpers/subscription-channels'
import { supportsUploadNotifications } from '../../renderer/helpers/uploadNotifications'
import { iconName } from '../format/icons.js'
import { profileChip } from '../format/profiles.js'
import { locale, t } from '../format/text.js'
import { ask, openSheet } from './effects.js'
import { showError, showToast } from './toasts.js'

/** @typedef {import('./effects.js').Effect} Effect */
/** @typedef {{ id: string, name: string, thumbnail?: string | null, handle?: string | null }} Channel */
/** Whether all, some or none of the channels have something. @typedef {'on' | 'mixed' | 'off'} State */

const { getters } = store

/** @param {boolean | 'mixed'} value @returns {State} */
const stateOf = value => value === 'mixed' ? 'mixed' : value ? 'on' : 'off'

/** The profiles that share subscriptions with the active one, starting with the one that has them all. @returns {any[]} */
const sharingProfiles = () => getters.getDataScopeProfiles

/** The saved subscriptions of the channels, which their settings are saved with. @param {string[]} ids @returns {any[]} */
function savedChannels(ids) {
  const wanted = new Set(ids)
  return getters.getSubscriptionRootProfile.subscriptions.filter((/** @type {{ id: string }} */ channel) => wanted.has(channel.id))
}

/** @param {string[]} ids */
const settingsOf = ids => useSubscriptionChannelSettings(() => savedChannels(ids))

/** @param {string[]} keys their keys in the groups */
function followedChannelsOf(keys) {
  const wanted = new Set(keys)
  return getFollowedChannels().filter(channel => wanted.has(getPlatformChannelKey(channel)))
}

/** What followed channels can notify about, and whether they do. @param {import('../../renderer/helpers/platformFeed').FollowedChannel[]} channels */
export const followNotifications = channels => usePlatformFollowSettings(channels).notificationTypes.value
  .map(({ id, label, icon, state }) => ({ id, label, icon: iconName(icon), state: stateOf(state) }))

/** `count` is the limit, and null for the other choices. @param {number | null | undefined | 'mixed'} limit */
const dailyLimit = limit => ({
  choice: limit === 'mixed' ? 'mixed' : limit === undefined ? 'global' : limit === null ? 'unlimited' : 'count',
  count: typeof limit === 'number' ? limit : null,
  max: MAX_SUBSCRIPTION_DAILY_VIDEO_LIMIT,
})

const bellAvailable = () => supportsUploadNotifications && getters.getNotificationMode !== 'off'

/** The profiles that have the channel while the active one doesn't. @param {string} id @returns {any[]} */
function otherSubscribers(id) {
  const profiles = sharingProfiles()
  if (profiles.length < 2 || getters.getActiveSubscribedChannelIdSet.has(id) || !getters.getSubscribedChannelIdSet.has(id)) return []
  const sets = getters.getDataScopeSubscribedChannelIdSets
  const root = getters.getSubscriptionRootProfile._id
  const others = profiles.filter(profile => profile._id !== root && profile._id !== getters.getActiveProfile._id && sets.get(profile._id)?.has(id))
  // The first profile has every channel of the others, so it is only listed alone.
  return others.length > 0 ? others : [profiles[0]]
}

/** What the subscribe button of a channel shows. @param {{ id: string }} channel */
export function subscribeButton({ id }) {
  const subscribed = getters.getActiveSubscribedChannelIdSet.has(id)
  const others = otherSubscribers(id)
  const [saved] = subscribed ? savedChannels([id]) : []
  const names = others.map(profile => translateProfileName(profile, t))
  return {
    subscribed,
    label: subscribed ? t('Channel.Unsubscribe') : t('Channel.Subscribe'),
    bell: subscribed && bellAvailable()
      ? { on: hasSubscriptionNotifications(settingsOf([id]).channelSettings(saved ?? { id })), label: t('Channel.Notify about new uploads') }
      : null,
    // Unsubscribed channels keep the settings when there are other profiles, which can subscribe without switching.
    hasOptions: subscribed || sharingProfiles().length > 1,
    optionsLabel: others.length === 0
      ? t('Channel.Subscription settings')
      : t('Channel.Subscription settings subscribed elsewhere', { profiles: new Intl.ListFormat(locale(), { style: 'long', type: 'conjunction' }).format(names) }),
    others: others.slice(0, 2).map(profileChip),
  }
}

/**
 * Which of the groups hold the channels.
 * @param {string[]} ids their keys in the groups, see `SubscriptionGroup`
 * @returns {{ id: string, name: string, icon?: string, state: State }[]}
 */
function groupStates(ids) {
  return getters.getSubscriptionGroupList.map((/** @type {any} */ group) => {
    const members = new Set(group.channelIds)
    const count = ids.filter(id => members.has(id)).length
    return { id: group.id, name: group.name, icon: group.icon ? iconName(typeof group.icon === 'string' ? ['fas', group.icon] : group.icon) : undefined, state: stateOf(count > 0 && (count === ids.length || 'mixed')) }
  })
}

/**
 * The settings of one channel, or of several that are changed together.
 * @param {{ ids: string[] }} input their keys in the groups. Only several can have channels on other platforms.
 */
function subscriptionOptions({ ids }) {
  const [id] = ids
  const single = ids.length === 1
  const followed = followedChannelsOf(ids)
  const followedPlatforms = new Set(followed.map(channel => channel.platform))
  const subscribed = single ? getters.getActiveSubscribedChannelIdSet.has(id) : savedChannels(ids).length > 0
  const settings = settingsOf(ids)
  const profiles = sharingProfiles()
  const active = getters.getActiveProfile._id
  const canNotify = bellAvailable()
  return {
    title: t('Channel.Subscription settings'),
    description: single ? null : t('Profile.{number} selected', { number: ids.length }),
    preferences: subscribed
      ? {
          feedTypes: getSubscriptionFeedTypeOptions(t).map(({ id: type, label, icon }) => ({
            id: type,
            label,
            icon: iconName(icon),
            shown: stateOf(settings.selectedFeedTypeStates.value[type]),
            notifies: canNotify ? stateOf(settings.selectedNotificationFeedTypeStates.value[type]) : null,
          })),
          notificationsOff: single && canNotify && !savedChannels(ids).some(channel => hasSubscriptionNotifications(settings.channelSettings(channel))),
          dailyLimit: dailyLimit(settings.selectedDailyVideoLimit.value),
          membersOnly: settings.restrictedPlaybackConfigured.value ? stateOf(settings.selectedMembersOnlyState.value) : null,
        }
      : null,
    follow: followed.length > 0
      ? {
          platforms: PLATFORM_METADATA.filter(platform => followedPlatforms.has(platform.id)).map(platform => ({ name: platform.name, icon: iconName(PLATFORM_ICONS[platform.id]) })),
          notifications: followNotifications(followed),
          dailyLimit: dailyLimit(usePlatformFollowSettings(followed).dailyLimit.value),
          hidesRefreshErrors: usePlatformFollowSettings(followed).refreshErrorsHidden.value,
        }
      : null,
    profiles: single && profiles.length > 1
      ? [
          profiles[0],
          ...profiles.filter((profile, index) => index !== 0 && profile._id === active),
          ...profiles.filter((profile, index) => index !== 0 && profile._id !== active),
        ].map(profile => ({ ...profileChip(profile), active: profile._id === active, subscribed: isProfileSubscribed(profile, id) }))
      : [],
    groups: subscribed ? groupStates(ids) : null,
  }
}

/** @param {string | undefined} profileId */
const profileOf = profileId => profileId === undefined ? getters.getActiveProfile : getters.getProfileList.find((/** @type {any} */ profile) => profile._id === profileId)

/**
 * Subscribes a profile, or asks before it unsubscribes when the setting says so.
 * @param {Channel & { profileId?: string, openOptions?: boolean, inOptions?: boolean }} channel `openOptions` is
 *   for pages that show the settings after subscribing, and `inOptions` for those settings
 * @returns {Promise<Effect | null>}
 */
async function toggleSubscription({ id, name, thumbnail = null, handle = null, profileId, openOptions = false, inOptions = false }) {
  const profile = profileOf(profileId)
  if (!id || !profile) return null
  if (isProfileSubscribed(profile, id)) {
    if (getters.getUnsubscriptionPopupStatus) {
      return ask({
        title: t('Channel.Unsubscribe'),
        message: t('Channels.Unsubscribe Prompt', { channelName: name }),
        confirm: t('Yes'),
        icon: 'check',
        method: 'subscription.unsubscribe',
        input: { id, profileId: profile._id },
      })
    }
    await unsubscribeFromChannel(profile, id, t)
    return null
  }
  const showsOptions = openOptions && !inOptions && sharingProfiles().length > 1
  await subscribeToChannel(profile, { id, name, thumbnail, handle }, t, {
    settings: normalizeSubscriptionChannelSettings(getters.getSubscribedChannelsById.get(id)),
    // The settings already list the groups.
    offerGroups: !showsOptions && !inOptions,
  })
  return showsOptions ? openSheet('subscriptionOptions', { ids: [id], name, thumbnail, handle }) : null
}

let latestBell = 0
/** @type {AbortController | null} */
let bellToast = null

/** The bell only changes its icon, so a toast tells what it did. Only the latest one shows. @param {any} toast */
function showBellToast(toast) {
  bellToast?.abort()
  bellToast = new AbortController()
  showToast({ ...toast, abortSignal: bellToast.signal })
}

/** @param {string} message @param {() => void} turnOn */
function showNotificationsOffInSettings(message, turnOn) {
  showBellToast({ message, icon: ['fas', 'bell'], time: 10000, buttons: [{ label: t('Channel.Turn On Upload Notifications'), icon: ['fas', 'bell'], primary: true, action: turnOn }] })
}

/** Turning notifications on starts with every feed type. @param {{ id: string, name: string, enabled: boolean }} input */
async function setBell({ id, name: channelName, enabled }) {
  const bell = ++latestBell
  const [channel] = savedChannels([id])
  if (!channel) return
  const saved = await settingsOf([id]).persistChannelSettings(channel, { notificationFeedTypes: enabled ? getSubscriptionFeedTypeOptions(t).map(type => type.id) : [] })
  if (!saved || bell !== latestBell) return
  if (!enabled) {
    showBellToast({ message: t('Channel.Upload Notifications Off', { channelName }), icon: ['fas', 'bell-slash'] })
  } else if (getters.getEnableUploadNotifications) {
    showBellToast({ message: t('Channel.Upload Notifications On', { channelName }), icon: ['fas', 'bell'] })
  } else {
    showNotificationsOffInSettings(t('Channel.Upload Notifications Disabled In Settings', { channelName }), () => store.dispatch('updateEnableUploadNotifications', true))
  }
}

export const subscriptionSlices = {
  /** @param {{ id: string }} input */
  'subscription.button': subscribeButton,
  /** @param {{ ids: string[] }} input */
  'subscription.options': subscriptionOptions,
  /** @param {{ ids: string[] }} input the keys of channels on any platform */
  'subscription.groups': ({ ids }) => groupStates(ids),
  /** @param {{ platform: string, id: string }} input */
  'follow.button': followButton,
}

export const subscriptionApi = {
  'subscription.toggle': toggleSubscription,
  /** Once the user confirmed it. @param {{ id: string, profileId: string }} input */
  'subscription.unsubscribe': async ({ id, profileId }) => {
    const profile = profileOf(profileId)
    if (profile) await unsubscribeFromChannel(profile, id, t)
  },
  /** Unsubscribes the active profile from several channels, once the user confirmed it. @param {{ ids: string[] }} input */
  'subscription.unsubscribeAll': ({ ids }) => unsubscribeFromChannels(getters.getActiveProfile, ids, t),
  'subscription.setBell': setBell,
  /** Shows or hides a kind of upload in the feeds, or its notifications. Mixed ones turn on. @param {{ ids: string[], type: 'videos' | 'shorts' | 'live' | 'posts', notifications?: boolean }} input */
  'subscription.toggleFeedType': ({ ids, type, notifications }) => settingsOf(ids).updateSelectedFeedType(type, notifications ? 'notificationFeedTypes' : 'feedTypes'),
  /** @param {{ ids: string[], limit: 'global' | 'unlimited' | number }} input */
  'subscription.setDailyLimit': ({ ids, limit }) => settingsOf(ids).updateSelectedChannelLimit(String(limit)),
  /** @param {{ ids: string[], shown: boolean }} input */
  'subscription.setMembersOnly': ({ ids, shown }) => settingsOf(ids).updateSelectedShowMembersOnly(shown),

  'follow.toggle': toggleFollow,
  'follow.setBell': setFollowBell,
  /** Changes what followed channels notify about. Mixed ones turn on. @param {{ ids: string[], type: 'live' | 'videos' | 'clips' }} input */
  'follow.toggleNotification': async ({ ids, type }) => {
    // The selection is no longer what the bell confirmed.
    latestBell++
    bellToast?.abort()
    await usePlatformFollowSettings(followedChannelsOf(ids)).toggleNotification(type)
  },
  /** @param {{ ids: string[], limit: 'global' | 'unlimited' | number }} input */
  'follow.setDailyLimit': ({ ids, limit }) => usePlatformFollowSettings(followedChannelsOf(ids)).updateDailyLimit(String(limit)),
  /** Lists the errors of channels again that the user hid. @param {{ ids: string[] }} input */
  'follow.showRefreshErrors': ({ ids }) => usePlatformFollowSettings(followedChannelsOf(ids)).showRefreshErrors(),
}

/** Follows that are being saved, whose buttons wait. */
const busyFollows = reactive(new Set())

/** What the follow button of a channel on another site shows. @param {{ platform: string, id: string }} input */
function followButton({ platform, id }) {
  const channel = findFollowedChannel(platform, id)
  return {
    followed: Boolean(channel),
    label: channel ? t('Subscriptions.Platforms.Following') : t('Subscriptions.Platforms.Follow'),
    busy: busyFollows.has(`${platform}:${id}`),
    bell: channel && platformNotificationsAvailable() ? { on: getPlatformChannelNotifications(channel).length > 0, label: t('Channel.Notify about new uploads') } : null,
    optionsLabel: t('Subscriptions.Platforms.Follow Settings'),
    /** Its key in the groups. */
    key: channel ? getPlatformChannelKey(channel) : null,
  }
}

/** @param {{ platform: string, id: string }} input */
async function toggleFollow({ platform, id }) {
  const key = `${platform}:${id}`
  if (busyFollows.has(key)) return
  const channel = findFollowedChannel(platform, id)
  if (channel && !await confirmUnsubscription(t('Channels.Unsubscribe Prompt', { channelName: channel.name }))) return
  if (busyFollows.has(key)) return
  busyFollows.add(key)
  try {
    if (channel) {
      // Only the channel that the question named, unless it was unfollowed elsewhere meanwhile.
      if (findFollowedChannel(channel.platform, channel.id)) await unfollowPlatformChannel(channel)
    } else {
      const result = await followPlatformChannel(platform, id)
      if (result === null) showError(t('Subscriptions.Platforms.Channel Not Found'))
      else if (result.followed) offerGroupsForFollowed(getPlatformChannelKey(result.channel), result.channel.name, t)
    }
  } catch (error) {
    console.error('Failed to follow the channel', error)
    showError(t('Subscriptions.Platforms.Channel Could Not Be Loaded'))
  } finally {
    busyFollows.delete(key)
  }
}

/** @param {{ platform: string, id: string, enabled: boolean }} input */
async function setFollowBell({ platform, id, enabled }) {
  const bell = ++latestBell
  const channel = findFollowedChannel(platform, id)
  if (!channel) return
  const type = getMainNotificationType(platform)
  const saved = await updatePlatformChannelNotifications([channel], () => enabled ? [type] : [])
  if (!saved || bell !== latestBell) return
  if (!enabled) {
    showBellToast({ message: t('Channel.Upload Notifications Off', { channelName: channel.name }), icon: ['fas', 'bell-slash'] })
  } else if (type === 'videos') {
    showBellToast({ message: t('Channel.Upload Notifications On', { channelName: channel.name }), icon: ['fas', 'bell'] })
  } else if (getters.getTwitchLiveNotifications) {
    showBellToast({ message: t('Subscriptions.Platforms.Live Notifications On', { channel: channel.name }), icon: ['fas', 'bell'] })
  } else {
    showNotificationsOffInSettings(t('Subscriptions.Platforms.Live Notifications Disabled In Settings', { channel: channel.name }), () => store.dispatch('updateTwitchLiveNotifications', true))
  }
}
