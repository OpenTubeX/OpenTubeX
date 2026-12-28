import store from '../store/index'
import { channelGroupPrompt } from './contextMenuPrompts'
import { showToast } from './utils'

/**
 * What a toast that confirms new channels needs to offer adding them to a
 * group. Without groups the button would only lead to creating one, which the
 * subscription settings offer.
 * @param {string[]} channelIds their keys in subscription groups
 * @param {string} description the channel's name, or how many channels there are
 * @param {(key: string) => string} t
 */
export function addToGroupToastOptions(channelIds, description, t) {
  if (store.getters.getSubscriptionGroupList.length === 0) return {}
  return {
    time: 5000,
    buttons: [{
      label: t('Subscription Groups.Add to Group'),
      icon: ['fas', 'layer-group'],
      primary: true,
      action: () => { channelGroupPrompt.value = { channelIds, description } }
    }]
  }
}

/**
 * Offers to add a channel or feed that was just followed to a group. Its button
 * already confirms the follow, so nothing shows without groups.
 * @param {string} key its key in subscription groups
 * @param {string} name
 * @param {(key: string) => string} t
 */
export function offerGroupsForFollowed(key, name, t) {
  if (store.getters.getSubscriptionGroupList.length === 0) return
  showToast({
    message: t('Channel.Added channel to your subscriptions'),
    icon: ['fas', 'subscriptions'],
    ...addToGroupToastOptions([key], name, t)
  })
}
