import i18n from '../../i18n/index'
import { applyMemberChanges, sortGroupsByName } from '../../helpers/groups'
import { normalizePlaylistGroups, UNGROUPED_PLAYLIST_GROUP_ID } from '../../helpers/playlist-groups'

// The selected group is a view preference of this device, so it is not synced.
const ACTIVE_GROUP_STORAGE_KEY = 'UserPlaylists/activeGroup'

// Blocked site storage throws, which must not break loading the store.
function readActiveGroupId() {
  try {
    return localStorage.getItem(ACTIVE_GROUP_STORAGE_KEY)
  } catch (error) {
    console.error(`Failed to read ${ACTIVE_GROUP_STORAGE_KEY}`, error)
    return null
  }
}

function saveActiveGroupId(groupId) {
  try {
    if (groupId === null) {
      localStorage.removeItem(ACTIVE_GROUP_STORAGE_KEY)
    } else {
      localStorage.setItem(ACTIVE_GROUP_STORAGE_KEY, groupId)
    }
  } catch (error) {
    console.error(`Failed to save ${ACTIVE_GROUP_STORAGE_KEY}`, error)
  }
}

const state = {
  activePlaylistGroupId: readActiveGroupId()
}

const getters = {
  /** @returns {import('../../helpers/playlist-groups').PlaylistGroup[]} */
  getPlaylistGroupList: (_state, _getters, rootState) => {
    const collator = new Intl.Collator([i18n.global.locale.value, 'en'], { sensitivity: 'base', numeric: true })
    return sortGroupsByName(normalizePlaylistGroups(rootState.settings.playlistGroups), collator)
  },

  /**
   * The selected group's ID, `UNGROUPED_PLAYLIST_GROUP_ID`, or `null` for all
   * playlists. A deleted group selects all playlists again.
   * @returns {string | null}
   */
  getActivePlaylistGroupId: (state, getters) => {
    const groups = getters.getPlaylistGroupList
    const id = state.activePlaylistGroupId
    if (groups.length === 0) return null
    if (id === UNGROUPED_PLAYLIST_GROUP_ID || groups.some(group => group.id === id)) return id
    return null
  },
}

const actions = {
  selectPlaylistGroup({ commit }, groupId) {
    commit('setActivePlaylistGroupId', groupId)
  },

  /**
   * @param {Omit<import('../../helpers/playlist-groups').PlaylistGroup, 'id'>} group
   * @returns {Promise<string | null>} the new group's ID
   */
  async createPlaylistGroup({ dispatch }, group) {
    const id = crypto.randomUUID()
    const saved = await dispatch('updatePlaylistGroups', groups => [...normalizePlaylistGroups(groups), { id, ...group }])
    return saved ? id : null
  },

  // Applies only the editor's membership changes (`addedIds`, `removedIds`), so
  // playlists another window or device added or removed meanwhile stay.
  savePlaylistGroup({ dispatch }, { group, addedIds, removedIds }) {
    // Another device can delete the group while it is being edited. Saving then
    // restores it with the edits.
    return dispatch('updatePlaylistGroups', value => {
      const groups = normalizePlaylistGroups(value)
      const saved = groups.find(existing => existing.id === group.id)
      if (saved === undefined) return [...groups, group]
      const edited = { ...group, playlistIds: applyMemberChanges(saved.playlistIds, addedIds, removedIds) }
      return groups.map(existing => existing.id === group.id ? edited : existing)
    })
  },

  // The playlists stay, and show under Ungrouped unless another group has them.
  async deletePlaylistGroup({ commit, dispatch, state }, groupId) {
    const saved = await dispatch('updatePlaylistGroups', groups => normalizePlaylistGroups(groups).filter(group => {
      return group.id !== groupId
    }))
    if (saved && state.activePlaylistGroupId === groupId) commit('setActivePlaylistGroupId', null)
    return saved
  },

  // Adds a playlist's new key to the groups that hold its old key, which stays
  // for the devices that still use it.
  addPlaylistKeyToGroups({ dispatch }, { fromKey, toKey }) {
    // Checks the saved groups, as another window may have just added the old key.
    return dispatch('updatePlaylistGroups', value => {
      const groups = normalizePlaylistGroups(value)
      if (!groups.some(group => group.playlistIds.includes(fromKey) && !group.playlistIds.includes(toKey))) return value
      return groups.map(group => {
        return group.playlistIds.includes(fromKey) && !group.playlistIds.includes(toKey)
          ? { ...group, playlistIds: [...group.playlistIds, toKey] }
          : group
      })
    })
  },

  // Changes only this playlist in the saved groups, so another window's edits stay
  setPlaylistInPlaylistGroup({ dispatch }, { groupId, playlistId, included }) {
    return dispatch('updatePlaylistGroups', groups => normalizePlaylistGroups(groups).map(group => {
      if (group.id !== groupId || group.playlistIds.includes(playlistId) === included) return group
      return {
        ...group,
        playlistIds: included
          ? [...group.playlistIds, playlistId]
          : group.playlistIds.filter(id => id !== playlistId),
      }
    }))
  },
}

const mutations = {
  setActivePlaylistGroupId(state, groupId) {
    state.activePlaylistGroupId = groupId
    saveActiveGroupId(groupId)
  },
}

export default {
  state,
  getters,
  actions,
  mutations
}
