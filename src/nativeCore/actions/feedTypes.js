// @ts-check
import store from '../../renderer/store/index'
import { getSubscriptionFeedTypeOptions, getUpdatedSubscriptionFeedTypes, normalizeSubscriptionChannelSettings } from '../../renderer/helpers/subscription-channels'
import { ERROR_TOAST_ICON, showToast } from './toasts.js'
import { t } from '../format/text.js'

/** Each hide starts with the settings that the one before it saved. */
let pending = Promise.resolve()

/**
 * The menu entry that leaves a channel's videos of the feed's type out of the feeds.
 * @param {string | null | undefined} channelId
 * @param {string | undefined} feedType
 * @param {boolean} isPost posts and videos inside them have their own settings
 */
export function hideFeedTypeItem(channelId, feedType, isPost) {
  if (!channelId || !feedType || isPost !== (feedType === 'posts')) return null
  const type = getSubscriptionFeedTypeOptions(t).find(option => option.id === feedType)
  const channel = store.getters.getSubscribedChannelsById.get(channelId)
  if (!type || !channel || !normalizeSubscriptionChannelSettings(channel).feedTypes.includes(type.id)) return null
  return {
    label: t('Subscriptions.Never show {type} from this channel in feeds again', { type: type.label }),
    icon: ['fas', 'eye-slash'],
    run: () => hideFeedType(channelId, feedType),
  }
}

/** @param {string} channelId @param {string} feedType */
function hideFeedType(channelId, feedType) {
  // A profile switch before the queued save runs doesn't move it.
  const profileId = store.getters.getSubscriptionRootProfile._id
  pending = pending.then(async () => {
    try {
      const channel = store.getters.profileById(profileId)?.subscriptions.find((/** @type {{ id: string }} */ entry) => entry.id === channelId)
      const saved = await store.dispatch('updateChannelSettings', {
        channelId,
        profileId,
        settings: { feedTypes: getUpdatedSubscriptionFeedTypes(normalizeSubscriptionChannelSettings(channel).feedTypes, /** @type {any} */ (feedType), false) },
      })
      if (!saved) throw new Error('Failed to save the feed types of a channel')
    } catch (error) {
      console.error(error)
      showToast({ message: t('Channel.Failed to save subscription settings'), icon: ERROR_TOAST_ICON })
    }
  })
  return pending
}
