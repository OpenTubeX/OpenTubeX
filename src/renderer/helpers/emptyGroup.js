import store from '../store/index'
import { shownFollowedChannels } from './platformFeed'
import { shownRssFeeds } from './rssFeeds'
import { UNGROUPED_SUBSCRIPTION_GROUP_ID } from './subscription-groups'

/**
 * Why a list has no channels for the selected subscription group, although the
 * user follows some that it could show.
 * @param {(key: string) => string} t
 * @returns {{ icon: [string, string], message: string }}
 */
export function getEmptyGroupState(t) {
  const groupId = store.getters.getActiveSubscriptionGroupId
  const showsOthers = store.getters.getActiveFeedSubscriptions.length > 0 || shownFollowedChannels.value.length > 0 || shownRssFeeds.value.length > 0
  if (groupId === null) {
    return { icon: ['fas', 'eye-slash'], message: showsOthers ? t('Subscription Groups.Hidden From All Here') : t('Subscription Groups.All Hidden From All') }
  }
  if (showsOthers) return { icon: ['fas', 'layer-group'], message: t('Subscription Groups.No Channels Here') }
  return groupId === UNGROUPED_SUBSCRIPTION_GROUP_ID
    ? { icon: ['fas', 'check'], message: t('Subscription Groups.No Ungrouped Channels') }
    : { icon: ['fas', 'layer-group'], message: t('Subscription Groups.Empty Group') }
}
