import { normalizePlaylistGroups, UNGROUPED_PLAYLIST_GROUP_ID } from '../../helpers/playlist-groups'
import { createGroupModule } from './group-module'

// Deleting a group keeps its playlists, which show under Ungrouped unless
// another group has them.
const groups = createGroupModule({
  settingId: 'playlistGroups',
  update: 'updatePlaylistGroups',
  /** @type {(value: unknown) => import('../../helpers/playlist-groups').PlaylistGroup[]} */
  normalize: normalizePlaylistGroups,
  membersKey: 'playlistIds',
  memberKey: 'playlistId',
  storageKey: 'UserPlaylists/activeGroup',
  names: {
    activeId: 'activePlaylistGroupId',
    list: 'getPlaylistGroupList',
    select: 'selectPlaylistGroup',
    create: 'createPlaylistGroup',
    save: 'savePlaylistGroup',
    delete: 'deletePlaylistGroup',
    setMember: 'setPlaylistInPlaylistGroup',
    setActiveId: 'setActivePlaylistGroupId',
  },
})

const getters = {
  ...groups.getters,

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
  ...groups.actions,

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
}

export default {
  state: groups.state,
  getters,
  actions,
  mutations: groups.mutations
}
