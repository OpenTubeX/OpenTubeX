import store from '../store/index'
import { MAIN_PROFILE_ID } from '../../constants'
import { getCurrentYouTubeAccount } from './api/youtube-account'
import { channelGroupPrompt } from './contextMenuPrompts'
import { normalizeChannelHandle } from './feed-metadata'
import { normalizeSubscriptionChannelSettings } from './subscription-channels'
import { showToast } from './utils'
import { mirrorYouTubeSubscription } from './youtube-sync'

/**
 * @param {{ subscriptions: { id: string }[] }} profile
 * @param {string} channelId
 */
export function isProfileSubscribed(profile, channelId) {
  return profile.subscriptions.some(channel => channel.id === channelId)
}

/**
 * The profiles that share subscriptions with a profile: only itself when it
 * keeps its data separate, otherwise the shared ones, starting with All Channels.
 * @param {{ _id: string, separate?: boolean }} profile
 */
function profilesSharingWith(profile) {
  return profile.separate === true
    ? [profile]
    : store.getters.getProfileList.filter(prof => prof.separate !== true)
}

let changes = Promise.resolve(true)

/**
 * Runs subscription changes one at a time, so each one is saved and queued
 * for YouTube before the next starts, and YouTube gets them in the same order.
 * @param {() => Promise<boolean>} change
 */
function queueChange(change) {
  const result = changes.then(change)
  changes = result.catch(() => false)
  return result
}

/** @param {(key: string, ...args: unknown[]) => string} t */
function showSaveFailedToast(t) {
  showToast({ message: t('Channel.Failed to save subscription settings'), icon: ['fas', 'circle-exclamation'] })
}

/**
 * Subscribes a profile, and All Channels when it lacks the channel. A
 * separate profile is its own root, and only All Channels mirrors YouTube.
 * @param {{ _id: string, separate?: boolean, subscriptions: { id: string }[] }} profile
 * @param {{ id: string, name: string, thumbnail?: string | null, handle?: string | null }} channel
 * @param {(key: string, ...args: unknown[]) => string} t
 * @param {object} [options]
 * @param {ReturnType<typeof normalizeSubscriptionChannelSettings>} [options.settings]
 * @param {boolean} [options.offerGroups] whether the confirmation offers to
 *   add the channel to a group, for callers that don't show the groups themselves
 * @param {ReturnType<typeof getCurrentYouTubeAccount>} [options.account] the YouTube
 *   account in use when the user subscribed, for callers that load the channels first
 * @returns {Promise<boolean>} whether the subscription was saved
 */
export function subscribeToChannel(profile, channel, t, options) {
  return subscribeToChannels(profile, [channel], t, options)
}

/**
 * Subscribes a profile to several channels, like `subscribeToChannel`, with one
 * confirmation for all of them.
 * @param {{ _id: string, separate?: boolean }} profile
 * @param {{ id: string, name: string, thumbnail?: string | null, handle?: string | null }[]} channels
 * @param {(key: string, ...args: unknown[]) => string} t
 * @param {Parameters<typeof subscribeToChannel>[3]} [options]
 * @returns {Promise<boolean>} whether all subscriptions were saved
 */
export function subscribeToChannels(profile, channels, t, { account = getCurrentYouTubeAccount(), ...options } = {}) {
  return queueChange(() => saveSubscriptions(profile, channels, t, { ...options, account }))
}

/** @type {typeof subscribeToChannels} */
async function saveSubscriptions(profile, channels, t, { settings, offerGroups = false, account }) {
  /** @type {string[]} */
  const mirroredIds = []
  let savedAll = true
  for (const channel of channels) {
    const profileIds = await saveSubscription(profile, channel, settings)
    if (profileIds === null) {
      savedAll = false
      break
    }
    // Only the first profile to subscribe adds the channel to All Channels.
    if (profileIds.includes(MAIN_PROFILE_ID)) mirroredIds.push(channel.id)
  }

  if (savedAll) showSubscribedToast(channels, t, offerGroups)
  else showSaveFailedToast(t)
  if (mirroredIds.length > 0) mirrorYouTubeSubscription(mirroredIds, true, account)
  return savedAll
}

/**
 * @param {{ _id: string, separate?: boolean }} queuedProfile
 * @param {{ id: string, name: string, thumbnail?: string | null, handle?: string | null }} channel
 * @param {ReturnType<typeof normalizeSubscriptionChannelSettings>} [settings]
 * @returns {Promise<string[] | null>} the profiles that were subscribed, null when saving failed
 */
async function saveSubscription(queuedProfile, { id, name, thumbnail = null, handle = null }, settings) {
  // Earlier changes, or another window, can delete the profile while this one waits. An
  // imported profile can reuse its ID, but not whether it shares its subscriptions.
  const profile = store.getters.getProfileList.find(prof => prof._id === queuedProfile._id)
  if (profile === undefined || (profile.separate === true) !== (queuedProfile.separate === true)) return null
  if (isProfileSubscribed(profile, id)) return []
  const root = profilesSharingWith(profile)[0]
  const profileIds = [profile._id]
  if (profile._id !== root._id && !isProfileSubscribed(root, id)) profileIds.push(root._id)

  // Not from the active profile, which can be another one by now
  const saved = root.subscriptions.find(channel => channel.id === id)
  const { feedTypes, notificationFeedTypes, showMembersOnly, showRefreshErrors, trackRemovedVideos, dailyVideoLimit } = settings ?? normalizeSubscriptionChannelSettings(saved)
  const channel = {
    id,
    name,
    thumbnail,
    feedTypes: [...feedTypes],
    notificationFeedTypes: [...notificationFeedTypes],
    showMembersOnly,
    showRefreshErrors,
    trackRemovedVideos
  }
  if (dailyVideoLimit !== undefined) channel.dailyVideoLimit = dailyVideoLimit
  // A saved handle can be newer than the one from a cached result.
  const channelHandle = saved?.handle ?? normalizeChannelHandle(handle)
  if (channelHandle !== null) channel.handle = channelHandle

  if (!await store.dispatch('addChannelToProfiles', { channel, profileIds })) return null
  // Profiles that already had the channel saved it without a handle.
  if (channelHandle !== null && saved?.handle === undefined && !profileIds.includes(root._id)) {
    store.dispatch('updateSubscriptionDetails', { channelId: id, channelHandle })
  }
  return profileIds
}

/**
 * @param {{ id: string, name: string }[]} channels
 * @param {(key: string, ...args: unknown[]) => string} t
 * @param {boolean} offerGroups
 */
function showSubscribedToast(channels, t, offerGroups) {
  // Without groups the button would only lead to creating one, which the subscription settings offer.
  const addToGroup = offerGroups && store.getters.getSubscriptionGroupList.length > 0
  const count = channels.length
  showToast({
    message: count === 1
      ? t('Channel.Added channel to your subscriptions')
      : t('Channels.Subscribed To Channels', { count }, count),
    icon: ['fas', 'subscriptions'],
    ...addToGroup && {
      time: 5000,
      buttons: [{
        label: t('Subscription Groups.Add to Group'),
        icon: ['fas', 'layer-group'],
        primary: true,
        action: () => {
          channelGroupPrompt.value = {
            channelIds: channels.map(channel => channel.id),
            description: count === 1 ? channels[0].name : t('Global.Counts.Channel Count', { count }, count)
          }
        }
      }]
    }
  })
}

/**
 * Unsubscribes a profile. Unsubscribing the root profile, All Channels or a
 * separate profile, unsubscribes every profile that shares its data.
 * @param {{ _id: string, separate?: boolean }} profile
 * @param {string} channelId
 * @param {(key: string, ...args: unknown[]) => string} t
 * @returns {Promise<boolean>} whether the removal was saved
 */
export function unsubscribeFromChannel(profile, channelId, t) {
  return unsubscribeFromChannels(profile, [channelId], t)
}

/**
 * Unsubscribes a profile from several channels in one save, like
 * `unsubscribeFromChannel`, with one confirmation for all of them.
 * @param {{ _id: string, separate?: boolean }} profile
 * @param {string[]} channelIds
 * @param {(key: string, ...args: unknown[]) => string} t
 * @returns {Promise<boolean>} whether the removal was saved
 */
export function unsubscribeFromChannels(profile, channelIds, t) {
  // The account can change before the removal is saved
  const account = getCurrentYouTubeAccount()
  return queueChange(() => saveUnsubscriptions(profile, channelIds, t, account))
}

/**
 * @param {{ _id: string, separate?: boolean }} profile
 * @param {string[]} channelIds
 * @param {(key: string, ...args: unknown[]) => string} t
 * @param {ReturnType<typeof getCurrentYouTubeAccount>} account
 */
async function saveUnsubscriptions(profile, channelIds, t, account) {
  if (channelIds.length === 0) return true
  const profiles = profilesSharingWith(profile)
  const rootId = profiles[0]._id
  const removedIds = new Set(channelIds)
  const profileIds = profile._id === rootId
    ? profiles
        .filter(prof => prof._id === rootId || prof.subscriptions.some(channel => removedIds.has(channel.id)))
        .map(prof => prof._id)
    : [profile._id]

  if (!await store.dispatch('removeChannelFromProfiles', { channelIds, profileIds })) {
    showSaveFailedToast(t)
    return false
  }
  if (profile._id === MAIN_PROFILE_ID) mirrorYouTubeSubscription(channelIds, false, account)

  showToast({
    message: channelIds.length === 1
      ? t('Channel.Channel has been removed from your subscriptions')
      : t('Channels.Unsubscribed From Channels', { count: channelIds.length }, channelIds.length),
    icon: ['fas', 'trash']
  })

  if (profileIds.length > 1) {
    showToast({
      message: t('Channel.Removed subscription from {count} other channel(s)', { count: profileIds.length - 1 }, profileIds.length - 1),
      icon: ['fas', 'trash'],
    })
  }
  return true
}
