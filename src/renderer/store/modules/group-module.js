import i18n from '../../i18n/index'
import { applyMemberChanges, sortGroupsByName } from '../../helpers/groups'

/**
 * The store module of groups that a setting holds, such as subscription and
 * playlist groups. Edits apply to the saved groups, so edits from other
 * windows and devices stay. The selected group is a view preference of this
 * device, so it is not synced.
 * @param {object} options
 * @param {string} options.settingId The setting that holds the groups
 * @param {string} options.update The action that updates the setting
 * @param {(value: unknown) => { id: string }[]} options.normalize
 * @param {string} options.membersKey The field of a group that lists its members, such as `channelIds`
 * @param {string} options.memberKey The field of the member in `setMember`'s payload, such as `channelId`
 * @param {string} options.storageKey The local storage key of the selected group
 * @param {{ activeId: string, list: string, select: string, create: string, save: string, delete: string, setMember: string, setMembers?: string, setActiveId: string }} options.names
 *   The names of the selected group's state, the getter of the groups by name,
 *   and the actions and the mutation
 */
export function createGroupModule({ settingId, update, normalize, membersKey, memberKey, storageKey, names }) {
  // Blocked site storage throws, which must not break loading the store.
  function readActiveGroupId() {
    try {
      return localStorage.getItem(storageKey)
    } catch (error) {
      console.error(`Failed to read ${storageKey}`, error)
      return null
    }
  }

  function saveActiveGroupId(groupId) {
    try {
      if (groupId === null) {
        localStorage.removeItem(storageKey)
      } else {
        localStorage.setItem(storageKey, groupId)
      }
    } catch (error) {
      console.error(`Failed to save ${storageKey}`, error)
    }
  }

  const state = {
    [names.activeId]: readActiveGroupId()
  }

  const getters = {
    [names.list]: (_state, _getters, rootState) => {
      const collator = new Intl.Collator([i18n.global.locale.value, 'en'], { sensitivity: 'base', numeric: true })
      return sortGroupsByName(normalize(rootState.settings[settingId]), collator)
    },
  }

  const actions = {
    [names.select]({ commit }, groupId) {
      commit(names.setActiveId, groupId)
    },

    /** @returns {Promise<string | null>} the new group's ID */
    async [names.create]({ dispatch }, group) {
      const id = crypto.randomUUID()
      const saved = await dispatch(update, groups => [...normalize(groups), { id, ...group }])
      return saved ? id : null
    },

    // Applies only the editor's membership changes (`addedIds`, `removedIds`),
    // so members another window or device added or removed meanwhile stay.
    [names.save]({ dispatch }, { group, addedIds, removedIds }) {
      // Another device can delete the group while it is being edited. Saving
      // then restores it with the edits.
      return dispatch(update, value => {
        const groups = normalize(value)
        const saved = groups.find(existing => existing.id === group.id)
        if (saved === undefined) return [...groups, group]
        const edited = { ...group, [membersKey]: applyMemberChanges(saved[membersKey], addedIds, removedIds) }
        return groups.map(existing => existing.id === group.id ? edited : existing)
      })
    },

    // The members stay. Without groups left, a filter such as Ungrouped
    // ends too, so a later first group doesn't bring it back.
    async [names.delete]({ commit, dispatch, state }, groupId) {
      let remaining = 0
      const saved = await dispatch(update, groups => {
        const kept = normalize(groups).filter(group => group.id !== groupId)
        remaining = kept.length
        return kept
      })
      if (saved && (state[names.activeId] === groupId || remaining === 0)) commit(names.setActiveId, null)
      return saved
    },

    // Changes only this member in the saved groups, so another window's edits stay
    [names.setMember]({ dispatch }, { groupId, [memberKey]: memberId, included }) {
      return dispatch(update, groups => normalize(groups).map(group => {
        if (group.id !== groupId || group[membersKey].includes(memberId) === included) return group
        return {
          ...group,
          [membersKey]: included
            ? [...group[membersKey], memberId]
            : group[membersKey].filter(id => id !== memberId),
        }
      }))
    },
  }

  if (names.setMembers) {
    // Adds or removes many members in one save, such as a selection of them
    actions[names.setMembers] = ({ dispatch, getters }, { groupId, memberIds, included }) => {
      // Saving nothing would still count as an edit for sync
      const current = getters[names.list].find(group => group.id === groupId)
      if (current !== undefined) {
        const members = new Set(current[membersKey])
        if (memberIds.every(id => members.has(id) === included)) return Promise.resolve(true)
      }
      return dispatch(update, groups => normalize(groups).map(group => {
        if (group.id !== groupId) return group
        const members = new Set(group[membersKey])
        const changed = memberIds.filter(id => members.has(id) !== included)
        if (changed.length === 0) return group
        if (included) {
          return { ...group, [membersKey]: [...group[membersKey], ...new Set(changed)] }
        }
        const removed = new Set(changed)
        return { ...group, [membersKey]: group[membersKey].filter(id => !removed.has(id)) }
      }))
    }
  }

  const mutations = {
    [names.setActiveId](state, groupId) {
      state[names.activeId] = groupId
      saveActiveGroupId(groupId)
    },
  }

  return { state, getters, actions, mutations }
}
