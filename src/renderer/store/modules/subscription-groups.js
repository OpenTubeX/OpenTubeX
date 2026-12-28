import { normalizeIds } from '../../helpers/groups'
import {
  createFeedGroupFilter,
  createGroupFilter,
  filterByGroup,
  normalizeSubscriptionGroups,
  UNGROUPED_SUBSCRIPTION_GROUP_ID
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
    setMembers: 'setChannelsInSubscriptionGroup',
    setActiveId: 'setActiveSubscriptionGroupId',
  },
})

const getters = {
  ...groups.getters,

  getActiveSubscriptionGroup: (state, getters) => {
    return getters.getSubscriptionGroupList.find(group => group.id === state.activeSubscriptionGroupId) ?? null
  },

  /**
   * The selected group's ID, `UNGROUPED_SUBSCRIPTION_GROUP_ID`, or `null` for
   * all subscriptions. A deleted group selects all subscriptions again.
   * @returns {string | null}
   */
  getActiveSubscriptionGroupId: (state, getters) => {
    if (getters.getSubscriptionGroupList.length === 0) return null
    if (state.activeSubscriptionGroupId === UNGROUPED_SUBSCRIPTION_GROUP_ID) return UNGROUPED_SUBSCRIPTION_GROUP_ID
    return getters.getActiveSubscriptionGroup?.id ?? null
  },

  /** Which channels on any platform are in the active group, see `createGroupFilter` */
  getActiveGroupFilter: (_state, getters) => createGroupFilter(getters.getActiveSubscriptionGroupId, getters.getSubscriptionGroupList),

  /** Which channels on any platform the Subscriptions feeds show for the active group */
  getActiveFeedFilter: (_state, getters) => createFeedGroupFilter(getters.getActiveSubscriptionGroupId, getters.getSubscriptionGroupList),

  /** Subscriptions of the active profile, limited to the active group */
  getActiveGroupSubscriptions: (_state, getters) => {
    return filterByGroup(getters.getActiveProfile.subscriptions, getters.getActiveGroupFilter, channel => channel.id)
  },

  /** Subscriptions shown by the Subscriptions feeds for the active group */
  getActiveFeedSubscriptions: (_state, getters) => {
    return filterByGroup(getters.getActiveProfile.subscriptions, getters.getActiveFeedFilter, channel => channel.id)
  },

  getSubscribedChannelsCustomOrderList: (_state, _getters, rootState) => {
    return normalizeIds(rootState.settings.subscribedChannelsCustomOrder)
  },
}

const actions = {
  ...groups.actions,

  // Deleting a group also unpins it from the navigation
  async deleteSubscriptionGroup(context, groupId) {
    const saved = await groups.actions.deleteSubscriptionGroup(context, groupId)
    // Checks the saved pins, which can have one from another window that this one hasn't received yet.
    // Leaving the list as it is skips the write when the group wasn't pinned.
    if (saved) {
      await context.dispatch('updatePinnedSubscriptionGroupIds', ids => ids.includes(groupId) ? ids.filter(id => id !== groupId) : ids)
    }
    return saved
  },
}

export default {
  state: groups.state,
  getters,
  actions,
  mutations: groups.mutations
}
