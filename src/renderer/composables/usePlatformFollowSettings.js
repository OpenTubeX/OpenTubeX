import { computed, toValue } from 'vue'

import i18n from '../i18n/index'
import store from '../store/index'
import { supportsNotificationHistory } from '../helpers/notificationHistory'
import {
  getPlatformChannelNotifications,
  PLATFORM_NOTIFICATION_TYPES,
  updatePlatformChannelDailyLimit,
  updatePlatformChannelNotifications,
  updatePlatformChannelRefreshErrors
} from '../helpers/platformFeed'
import { getSelectedState, parseSubscriptionDailyVideoLimit } from '../helpers/subscription-channels'
import { showToast } from '../helpers/utils'
import { findPlatformMetadata } from '../../platforms/routes'

/** @import { FollowedChannel, PlatformNotificationType } from '../helpers/platformFeed' */

const NOTIFICATION_ICONS = { live: ['fas', 'tower-broadcast'], videos: ['fas', 'video'], clips: ['fas', 'film'] }

/** Whether followed channels can notify about their streams and uploads */
export function platformNotificationsAvailable() {
  return supportsNotificationHistory && store.getters.getNotificationMode !== 'off'
}

/**
 * Whether the app looks for this kind of news on a platform.
 * @param {string} platform
 * @param {PlatformNotificationType} type
 */
function offersNotification(platform, type) {
  const metadata = findPlatformMetadata(platform)
  return type === 'videos' || (type === 'live' ? metadata?.liveNotifications : metadata?.feedClips) === true
}

/**
 * Only the desktop app plays the live streams of followed Twitch channels on
 * its own, see main/twitchLiveAutoplay.js, as the mobile apps don't run in the
 * background. The streams play in background tabs.
 * @param {string} platform
 */
function offersLiveAutoplay(platform) {
  return !!process.env.IS_ELECTRON && store.getters.getTabsEnabled && platform === 'twitch'
}

/**
 * Edits the settings of followed channels on other platforms, of one or of
 * several together. Each setting only applies to the channels whose platform
 * offers it.
 * @param {import('vue').MaybeRefOrGetter<FollowedChannel[]>} selected
 */
export function usePlatformFollowSettings(selected) {
  const { t } = i18n.global

  /** @param {PlatformNotificationType} type */
  function channelsWithNotification(type) {
    return platformNotificationsAvailable() ? toValue(selected).filter(({ platform }) => offersNotification(platform, type)) : []
  }

  /** What the channels can notify about, and whether all, none or a `mixed` part of them do */
  const notificationTypes = computed(() => {
    const labels = { live: t('Global.Live'), videos: t('Global.Videos'), clips: t('Subscriptions.Platforms.Clips') }
    return PLATFORM_NOTIFICATION_TYPES.flatMap(type => {
      const channels = channelsWithNotification(type)
      if (channels.length === 0) return []
      const state = getSelectedState(channels, channel => getPlatformChannelNotifications(channel).includes(type))
      return [{ id: type, label: labels[type], icon: NOTIFICATION_ICONS[type], state }]
    })
  })

  /** `null` for all, `undefined` for the global limit, or `mixed` */
  const dailyLimit = computed(() => {
    const [first, ...others] = toValue(selected).map(channel => channel.dailyVideoLimit)
    return others.every(limit => limit === first) ? first : 'mixed'
  })

  /** Only errors hidden from the feed can be shown again here */
  const refreshErrorsHidden = computed(() => toValue(selected).some(channel => channel.showRefreshErrors === false))

  const autoplayChannelIds = computed(() => toValue(selected).filter(({ platform }) => offersLiveAutoplay(platform)).map(({ id }) => id))
  /** `null` without a channel whose live streams can play on their own */
  const autoplayState = computed(() => {
    if (autoplayChannelIds.value.length === 0) return null
    const enabledIds = new Set(store.getters.getTwitchAutoplayLiveChannels)
    return getSelectedState(autoplayChannelIds.value, id => enabledIds.has(id))
  })

  /** @param {boolean} saved */
  function reportSaved(saved) {
    if (saved) return
    showToast({ message: t('Channel.Failed to save subscription settings'), icon: ['fas', 'circle-exclamation'] })
  }

  /** @param {PlatformNotificationType} type */
  async function toggleNotification(type) {
    const enabled = notificationTypes.value.find(({ id }) => id === type)?.state !== true
    reportSaved(await updatePlatformChannelNotifications(channelsWithNotification(type), current => (
      enabled ? [...current, type] : current.filter(item => item !== type)
    )))
  }

  /** @param {string} value a count, `global` or `unlimited` */
  async function updateDailyLimit(value) {
    reportSaved(await updatePlatformChannelDailyLimit(toValue(selected), parseSubscriptionDailyVideoLimit(value)))
  }

  async function showRefreshErrors() {
    reportSaved(await updatePlatformChannelRefreshErrors(toValue(selected), true))
  }

  /** @param {boolean} enabled */
  async function updateAutoplay(enabled) {
    const changed = new Set(autoplayChannelIds.value)
    reportSaved(await store.dispatch('updateTwitchAutoplayLiveChannels', ids => {
      const others = ids.filter(id => !changed.has(id))
      return enabled ? [...others, ...changed] : others
    }))
  }

  return { notificationTypes, dailyLimit, refreshErrorsHidden, autoplayState, toggleNotification, updateDailyLimit, showRefreshErrors, updateAutoplay }
}
