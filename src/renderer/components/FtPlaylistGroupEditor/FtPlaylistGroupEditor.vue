<template>
  <FtGroupEditor
    :group="group"
    :initial-item-ids="group?.playlistIds ?? initialPlaylistIds"
    :items="playlists"
    :name-placeholder="t('Tab Organizer.Icon Labels.Music')"
    :search-label="t('User Playlists.Search bar placeholder')"
    :load-more-label="t('User Playlists.Load More Playlists')"
    :empty-message="t(&quot;User Playlists['You have no playlists. Click on the create new playlist button to create a new one.']&quot;)"
    :empty-icon="['fas', 'list']"
    :delete-prompt="group === null ? '' : t('User Playlists.Playlist Groups.Delete Prompt', { groupName: group.name })"
    :save-group="save"
    :delete-group="remove"
    @close="emit('close')"
  >
    <template #picker="{ items, isSelected, toggle }">
      <FtCheckboxList
        class="playlistPicker"
        :labels="items.map(playlist => playlist.name)"
        :values="items.map(playlist => playlist.id)"
        :model-value="items.filter(playlist => isSelected(playlist.id)).map(playlist => playlist.id)"
        @update:model-value="ids => updateSelection(items, ids, isSelected, toggle)"
      />
    </template>
  </FtGroupEditor>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtCheckboxList from '../FtCheckboxList/FtCheckboxList.vue'
import FtGroupEditor from '../FtGroupEditor/FtGroupEditor.vue'

import store from '../../store/index'

import { isValidPlaylistBookmark, playlistBookmarkToListData } from '../../helpers/playlist-bookmarks'
import { playlistGroupKey } from '../../helpers/playlist-groups'

const props = defineProps({
  /** The group to edit, or `null` to create one */
  group: {
    type: Object,
    default: null
  },
  /** Playlist keys a new group starts with */
  initialPlaylistIds: {
    type: Array,
    default: () => []
  }
})

const emit = defineEmits(['close', 'created'])

const { locale, t } = useI18n()

// The playlists of the Playlists page: the user's own and the saved ones
const playlists = computed(() => {
  const collator = new Intl.Collator([locale.value, 'en'], { sensitivity: 'base', numeric: true })
  return [
    ...store.getters.getAllPlaylists,
    ...store.getters.getPlaylistBookmarks.filter(isValidPlaylistBookmark).map(playlistBookmarkToListData),
  ]
    .filter(playlist => typeof playlist.playlistName === 'string')
    .map(playlist => ({
      id: playlistGroupKey(playlist),
      name: playlist.playlistName,
      searchText: playlist.author ? `${playlist.playlistName}\n${playlist.author}` : playlist.playlistName,
    }))
    .sort((a, b) => collator.compare(a.name, b.name))
})

/**
 * @param {{ id: string }[]} items the listed playlists
 * @param {string[]} checkedIds the listed playlists that are checked now
 * @param {(id: string) => boolean} isSelected
 * @param {(id: string) => void} toggle
 */
function updateSelection(items, checkedIds, isSelected, toggle) {
  const checked = new Set(checkedIds)
  for (const { id } of items) {
    if (checked.has(id) !== isSelected(id)) toggle(id)
  }
}

/** @param {{ name: string, icon?: import('../../helpers/groups').GroupIcon, itemIds: string[], addedIds: string[], removedIds: string[] }} fields */
async function save({ itemIds, addedIds, removedIds, ...fields }) {
  const group = { ...fields, playlistIds: itemIds }
  if (props.group !== null) {
    return store.dispatch('savePlaylistGroup', { group: { id: props.group.id, ...group }, addedIds, removedIds })
  }
  const id = await store.dispatch('createPlaylistGroup', group)
  if (id === null) return false
  emit('created', id)
  return true
}

function remove() {
  return store.dispatch('deletePlaylistGroup', props.group.id)
}
</script>

<style scoped>
/* A centered column, so the checkboxes stay aligned with each other */
.playlistPicker {
  inline-size: fit-content;
  max-inline-size: 100%;
  margin-inline: auto;
}
</style>
