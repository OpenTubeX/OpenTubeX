import { normalizeIds } from '../../helpers/groups'
import {
  filterSubscriptionsByGroup,
  filterSubscriptionsForFeed,
  normalizeSubscriptionGroups
} from '../../helpers/subscription-groups'
import { createGroupModule } from './group-module'

const groups = createGroupModule({
  settingId: 'subscriptionGroups',
  update: 'updateSubscriptionGroups',
  /** @type {(value: unknown) => import('../../helpers/subscription-groups').SubscriptionGroup[]} */
  normalize: normalizeSubscriptionGroups,
  membersKey: 'channelIds',
  memberKey: 'channelId',
  storageKey: 'Subscriptions/activeGroup',
  names: {
    activeId: 'activeSubscriptionGroupId',
    list: 'getSubscriptionGroupList',
    select: 'selectSubscriptionGroup',
    create: 'createSubscriptionGroup',
    save: 'saveSubscriptionGroup',
    delete: 'deleteSubscriptionGroup',
    setMember: 'setChannelInSubscriptionGroup',
    setActiveId: 'setActiveSubscriptionGroupId',
  },
})

const getters = {
  ...groups.getters,

  getActiveSubscriptionGroup: (state, getters) => {
    return getters.getSubscriptionGroupList.find(group => group.id === state.activeSubscriptionGroupId) ?? null
  },

  /** Subscriptions of the active profile, limited to the active group */
  getActiveGroupSubscriptions: (_state, getters) => {
    return filterSubscriptionsByGroup(getters.getActiveProfile.subscriptions, getters.getActiveSubscriptionGroup)
  },

  /** Subscriptions shown by the Subscriptions feeds for the active group */
  getActiveFeedSubscriptions: (_state, getters) => {
    return filterSubscriptionsForFeed(
      getters.getActiveProfile.subscriptions,
      getters.getActiveSubscriptionGroup,
      getters.getSubscriptionGroupList
    )
  },

  getSubscribedChannelsCustomOrderList: (_state, _getters, rootState) => {
    return normalizeIds(rootState.settings.subscribedChannelsCustomOrder)
  },
}

export default {
  state: groups.state,
  getters,
  actions: groups.actions,
  mutations: groups.mutations
}
