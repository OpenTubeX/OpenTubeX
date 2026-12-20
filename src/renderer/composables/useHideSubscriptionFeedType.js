import { inject, ref } from 'vue'

import i18n from '../i18n/index'
import store from '../store'
import { getSubscriptionFeedTypeOptions, getUpdatedSubscriptionFeedTypes, normalizeSubscriptionChannelSettings } from '../helpers/subscription-channels'
import { showToast } from '../helpers/utils'

export const subscriptionFeedTypeKey = Symbol('subscriptionFeedType')

// Cards share this queue so each hide starts with the preceding save's settings.
let pendingFeedTypeUpdates = Promise.resolve()

/**
 * @param {() => string} getChannelId
 * @param {boolean} isPost
 */
export function useHideSubscriptionFeedType(getChannelId, isPost = false) {
  const feedType = inject(subscriptionFeedTypeKey, null)
  /** @type {import('vue').Ref<boolean> | null} */
  let saving = null

  function computeOption() {
    if (feedType === null || !feedType.value) return null
    const t = i18n.global.t
    const type = getSubscriptionFeedTypeOptions(t).find(entry => entry.id === feedType.value)
    // Embedded videos in posts must not change the embedded author's post settings.
    if (!type || isPost !== (type.id === 'posts')) return null
    const channel = store.getters.getSubscribedChannelsById.get(getChannelId())
    if (!channel || !normalizeSubscriptionChannelSettings(channel).feedTypes.includes(type.id)) return null

    return {
      label: t('Subscriptions.Never show {type} from this channel in feeds again', { type: type.label }),
      value: 'hideSubscriptionFeedType',
      icon: ['fas', 'eye-slash'],
      wrapLabel: true,
      disabled: saving?.value === true
    }
  }

  // Evaluated on demand only when the card's options/context menu opens,
  // avoiding per-card useI18n(), ref(), and computed() allocations during scroll.
  const option = {
    get value() {
      return computeOption()
    }
  }

  function hide() {
    if (!computeOption() || saving?.value) return
    const channelId = getChannelId()
    const typeToHide = feedType.value
    saving ??= ref(false)
    saving.value = true
    // A profile switch before the queued save runs doesn't move it.
    const profileId = store.getters.getSubscriptionRootProfile._id
    pendingFeedTypeUpdates = pendingFeedTypeUpdates.then(async () => {
      try {
        const currentChannel = store.getters.profileById(profileId)?.subscriptions.find(channel => channel.id === channelId)
        const saved = await store.dispatch('updateChannelSettings', {
          channelId,
          profileId,
          settings: {
            feedTypes: getUpdatedSubscriptionFeedTypes(
              normalizeSubscriptionChannelSettings(currentChannel).feedTypes,
              typeToHide,
              false
            )
          }
        })
        if (!saved) throw new Error('Failed to save subscription feed type')
      } catch (error) {
        console.error(error)
        showToast({
          message: i18n.global.t('Channel.Failed to save subscription settings'),
          icon: ['fas', 'circle-exclamation']
        })
      } finally {
        saving.value = false
      }
    })
    return pendingFeedTypeUpdates
  }

  return { hideSubscriptionFeedType: hide, hideSubscriptionFeedTypeOption: option }
}
