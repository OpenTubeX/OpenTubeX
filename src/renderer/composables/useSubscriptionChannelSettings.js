import { computed, shallowRef, toValue } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../store/index'
import { supportsUploadNotifications as uploadNotificationsSupported } from '../helpers/uploadNotifications'
import { showToast } from '../helpers/utils'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../helpers/restricted-playback'
import {
  formatSubscriptionDailyVideoLimit,
  getSubscriptionFeedTypeOptions,
  getUpdatedSubscriptionFeedTypes,
  normalizeSubscriptionChannelSettings,
  parseSubscriptionDailyVideoLimit
} from '../helpers/subscription-channels'

/**
 * @typedef {object} SubscriptionChannel
 * @property {string} id
 * @property {string[]|undefined} feedTypes
 * @property {string[]|undefined} notificationFeedTypes
 * @property {number|null|undefined} dailyVideoLimit
 * @property {boolean|undefined} showMembersOnly
 * @property {boolean|undefined} showRefreshErrors
 * @property {boolean|undefined} trackRemovedVideos
 */

// Shared by every editor, so one opened while another's saves are pending
// shows and builds on its edits instead of the saved settings. Keyed by
// `settingsKey`, as profiles that keep their data separate have their own.
const optimisticChannelSettings = shallowRef(new Map())
let updateSequence = 0
let pendingChannelSettingsUpdates = 0
let hasFailedChannelSettingsUpdate = false
let channelSettingsUpdateQueue = Promise.resolve()
const latestUpdateByChannel = new Map()

/**
 * @param {string} profileId the profile that saves the settings
 * @param {string} channelId
 */
function settingsKey(profileId, channelId) {
  return `${profileId}\0${channelId}`
}

/**
 * Edits the subscription settings of channels, one at a time or all selected
 * ones together. Edits show right away and are saved in order.
 * @param {import('vue').MaybeRefOrGetter<SubscriptionChannel[]>} selected
 *   the channels that the `selected` and `updateSelected…` members change
 */
export function useSubscriptionChannelSettings(selected) {
  const { t } = useI18n()

  const uploadNotificationsAvailable = computed(() => uploadNotificationsSupported && store.getters.getNotificationMode !== 'off')
  const restrictedPlaybackConfigured = computed(() => (
    hasConfiguredRestrictedPlaybackAuthentication(store.getters)
  ))
  // Removed videos are tracked on desktop, with the metadata history.
  const removedVideoTrackingEnabled = computed(() => (
    !!process.env.IS_ELECTRON && store.getters.getTrackRemovedVideos && store.getters.getEnableVideoMetadataCache
  ))

  const feedTypes = computed(() => getSubscriptionFeedTypeOptions(t))
  const selectedChannels = computed(() => toValue(selected))

  /** @param {SubscriptionChannel} channel */
  function channelSettings(channel) {
    // Pending saves keep the profile they were made in, while another one shows its own settings.
    const optimisticSettings = optimisticChannelSettings.value.get(settingsKey(store.getters.getSubscriptionRootProfile._id, channel.id))
    if (optimisticSettings !== undefined) return optimisticSettings
    return normalizeSubscriptionChannelSettings(channel)
  }

  /** @param {SubscriptionChannel} channel */
  function channelLimitValue(channel) {
    return formatSubscriptionDailyVideoLimit(channelSettings(channel).dailyVideoLimit)
  }

  /**
   * @param {SubscriptionChannel} channel
   * @param {'videos' | 'shorts' | 'live' | 'posts'} feedType
   * @param {'feedTypes' | 'notificationFeedTypes'} [key]
   */
  function isFeedTypeEnabled(channel, feedType, key = 'feedTypes') {
    return channelSettings(channel)[key].includes(feedType)
  }

  /**
   * Only fetched feed types can notify.
   * @param {SubscriptionChannel} channel
   * @param {'videos' | 'shorts' | 'live' | 'posts'} feedType
   */
  function isNotifying(channel, feedType) {
    return isFeedTypeEnabled(channel, feedType) && isFeedTypeEnabled(channel, feedType, 'notificationFeedTypes')
  }

  /**
   * @param {SubscriptionChannel} channel
   * @param {'feedTypes' | 'notificationFeedTypes'} [key]
   */
  function channelFeedTypeStates(channel, key = 'feedTypes') {
    return Object.fromEntries(feedTypes.value.map(({ id }) => [
      id,
      key === 'feedTypes' ? isFeedTypeEnabled(channel, id) : isNotifying(channel, id)
    ]))
  }

  /**
   * @param {(channel: SubscriptionChannel) => boolean} isEnabled
   * @param {SubscriptionChannel[]} [channels]
   * @returns {boolean | 'mixed'}
   */
  function selectedState(isEnabled, channels = selectedChannels.value) {
    const enabledCount = channels.filter(isEnabled).length

    if (enabledCount === 0) return false
    if (enabledCount === channels.length) return true
    return 'mixed'
  }

  /**
   * Notifications only apply to channels that show the feed type.
   * @param {'videos' | 'shorts' | 'live' | 'posts'} feedType
   * @param {'feedTypes' | 'notificationFeedTypes'} key
   */
  function selectedChannelsForFeedType(feedType, key) {
    return key === 'notificationFeedTypes'
      ? selectedChannels.value.filter(channel => isFeedTypeEnabled(channel, feedType))
      : selectedChannels.value
  }

  /**
   * @param {'videos' | 'shorts' | 'live' | 'posts'} feedType
   * @param {'feedTypes' | 'notificationFeedTypes'} [key]
   * @returns {boolean | 'mixed'}
   */
  function selectedFeedTypeState(feedType, key = 'feedTypes') {
    return selectedState(channel => (
      isFeedTypeEnabled(channel, feedType, key)
    ), selectedChannelsForFeedType(feedType, key))
  }

  const selectedFeedTypeStates = computed(() => Object.fromEntries(
    feedTypes.value.map(({ id }) => [id, selectedFeedTypeState(id)])
  ))
  const selectedNotificationFeedTypeStates = computed(() => Object.fromEntries(
    feedTypes.value.map(({ id }) => [id, selectedFeedTypeState(id, 'notificationFeedTypes')])
  ))
  const selectedMembersOnlyState = computed(() => selectedState(channel => (
    channelSettings(channel).showMembersOnly
  )))
  const selectedTrackRemovedVideosState = computed(() => selectedState(channel => (
    channelSettings(channel).trackRemovedVideos
  )))
  const selectedDailyVideoLimit = computed(() => {
    const [first, ...others] = selectedChannels.value.map(channel => channelSettings(channel).dailyVideoLimit)
    return others.every(limit => limit === first) ? first : 'mixed'
  })

  /**
   * @param {'videos' | 'shorts' | 'live' | 'posts'} feedType
   * @param {'feedTypes' | 'notificationFeedTypes'} [key]
   */
  function updateSelectedFeedType(feedType, key = 'feedTypes') {
    const enabled = selectedFeedTypeState(feedType, key) !== true
    persistChannelSettingsUpdates(selectedChannelsForFeedType(feedType, key)
      .filter(channel => isFeedTypeEnabled(channel, feedType, key) !== enabled)
      .map(channel => ({
        channel,
        patch: {
          [key]: getUpdatedSubscriptionFeedTypes(channelSettings(channel)[key], feedType, enabled)
        }
      })))
  }

  /** @param {boolean} enabled */
  function updateSelectedShowMembersOnly(enabled) {
    persistChannelSettingsUpdates(selectedChannels.value
      .filter(channel => channelSettings(channel).showMembersOnly !== enabled)
      .map(channel => ({ channel, patch: { showMembersOnly: enabled } })))
  }

  /** @param {boolean} enabled */
  function updateSelectedTrackRemovedVideos(enabled) {
    persistChannelSettingsUpdates(selectedChannels.value
      .filter(channel => channelSettings(channel).trackRemovedVideos !== enabled)
      .map(channel => ({ channel, patch: { trackRemovedVideos: enabled } })))
  }

  /** @param {string} value */
  function updateSelectedChannelLimit(value) {
    persistChannelSettingsUpdates(selectedChannels.value
      .filter(channel => channelLimitValue(channel) !== value)
      .map(channel => ({ channel, patch: { dailyVideoLimit: parseSubscriptionDailyVideoLimit(value) } })))
  }

  /**
   * @param {SubscriptionChannel} channel
   * @param {'videos' | 'shorts' | 'live' | 'posts'} feedType
   * @param {boolean} enabled
   * @param {'feedTypes' | 'notificationFeedTypes'} [key]
   */
  function updateFeedType(channel, feedType, enabled, key = 'feedTypes') {
    persistChannelSettings(channel, {
      [key]: getUpdatedSubscriptionFeedTypes(
        channelSettings(channel)[key],
        feedType,
        enabled
      )
    })
  }

  /**
   * @param {SubscriptionChannel} channel
   * @param {string} value
   */
  function updateChannelLimit(channel, value) {
    persistChannelSettings(channel, {
      dailyVideoLimit: parseSubscriptionDailyVideoLimit(value)
    })
  }

  /**
   * @param {SubscriptionChannel} channel
   * @param {boolean} value
   */
  function updateShowMembersOnly(channel, value) {
    persistChannelSettings(channel, { showMembersOnly: value })
  }

  /**
   * @param {SubscriptionChannel} channel
   * @param {{ feedTypes?: string[], notificationFeedTypes?: string[], dailyVideoLimit?: number|null|undefined, showMembersOnly?: boolean, showRefreshErrors?: boolean, trackRemovedVideos?: boolean }} patch
   * @returns {Promise<boolean>} whether the settings were saved
   */
  function persistChannelSettings(channel, patch) {
    return persistChannelSettingsUpdates([{ channel, patch }])
  }

  /**
   * @param {{ channel: SubscriptionChannel, patch: object }[]} updates
   * @returns {Promise<boolean>}
   */
  function persistChannelSettingsUpdates(updates) {
    if (updates.length === 0) return Promise.resolve(false)
    const sequence = ++updateSequence
    pendingChannelSettingsUpdates += 1
    // A profile switch before the queued save runs doesn't move it.
    const profileId = store.getters.getSubscriptionRootProfile._id
    const optimisticSettings = new Map(optimisticChannelSettings.value)
    for (const { channel, patch } of updates) {
      const key = settingsKey(profileId, channel.id)
      optimisticSettings.set(key, { ...channelSettings(channel), ...patch })
      latestUpdateByChannel.set(key, sequence)
    }
    optimisticChannelSettings.value = optimisticSettings

    channelSettingsUpdateQueue = channelSettingsUpdateQueue.then(async () => {
      let saved = false
      try {
        const payload = updates.map(({ channel, patch }) => ({ channelId: channel.id, settings: patch }))
        saved = updates.length === 1
          ? await store.dispatch('updateChannelSettings', { ...payload[0], profileId })
          : await store.dispatch('batchUpdateChannelSettings', { updates: payload, profileId })
      } catch (error) {
        console.error(error)
      } finally {
        const nextSettings = new Map(optimisticChannelSettings.value)
        for (const { channel } of updates) {
          const key = settingsKey(profileId, channel.id)
          if (latestUpdateByChannel.get(key) === sequence) {
            nextSettings.delete(key)
            latestUpdateByChannel.delete(key)
          }
        }
        optimisticChannelSettings.value = nextSettings
        if (!saved) hasFailedChannelSettingsUpdate = true
        pendingChannelSettingsUpdates -= 1
        if (pendingChannelSettingsUpdates === 0 && hasFailedChannelSettingsUpdate) {
          hasFailedChannelSettingsUpdate = false
          showToast({
            message: t('Channel.Failed to save subscription settings'),
            icon: ['fas', 'circle-exclamation']
          })
        }
      }
      return saved
    })
    return channelSettingsUpdateQueue
  }

  return {
    uploadNotificationsAvailable,
    restrictedPlaybackConfigured,
    removedVideoTrackingEnabled,
    channelSettings,
    channelFeedTypeStates,
    isFeedTypeEnabled,
    persistChannelSettings,
    updateFeedType,
    updateChannelLimit,
    updateShowMembersOnly,
    selectedFeedTypeStates,
    selectedNotificationFeedTypeStates,
    selectedMembersOnlyState,
    selectedTrackRemovedVideosState,
    selectedDailyVideoLimit,
    updateSelectedFeedType,
    updateSelectedShowMembersOnly,
    updateSelectedTrackRemovedVideos,
    updateSelectedChannelLimit,
  }
}
