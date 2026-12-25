<template>
  <FtPrompt
    autosize
    fixed-layout
    :label="title"
    @click="hideCreatePlaylistPrompt"
  >
    <FtFlexBox>
      <FtInput
        ref="playlistNameInput"
        :label="$t('User Playlists.Playlist Name')"
        :icon="['fas', 'list']"
        :placeholder="$t('Form Inputs.Example', { example: $t('Tab Organizer.Icon Labels.Music') })"
        :show-action-button="false"
        :value="playlistName"
        :maxlength="255"
        class="playlistNameInput"
        @input="handlePlaylistNameInput"
        @click="createNewPlaylist"
      />
    </FtFlexBox>
    <FtFlexBox v-if="playlistNameBlank">
      <p>
        {{ $t('User Playlists.SinglePlaylistView.Toast["Playlist name cannot be empty. Please input a name."]') }}
      </p>
    </FtFlexBox>
    <FtFlexBox v-if="playlistWithNameExists">
      <p>
        {{ $t('User Playlists.CreatePlaylistPrompt.Toast["There is already a playlist with this name. Please pick a different name."]') }}
      </p>
    </FtFlexBox>
    <FtFlexBox v-if="playlistNameRejectedByYouTube">
      <p>
        {{ $t('User Playlists.YouTube Invalid Characters', { characters: YOUTUBE_REJECTED_PLAYLIST_CHARACTERS }) }}
      </p>
    </FtFlexBox>
    <FtFlexBox v-if="copiesSourcePlaylist">
      <FtToggleSwitch
        :label="$t('User Playlists.Add New Source Videos')"
        :default-value="addNewSourceVideos"
        :tooltip="$t('User Playlists.Add New Source Videos Tooltip')"
        compact
        @change="addNewSourceVideos = $event"
      />
    </FtFlexBox>
    <FtFlexBox v-if="youTubeAvailable">
      <FtToggleSwitch
        :label="$t('User Playlists.CreatePlaylistPrompt.Create on YouTube')"
        :default-value="createOnYouTube"
        :disabled="youTubeRefusesVideos"
        :tooltip="youTubeRefusesVideos ? $t('User Playlists.YouTube Playlists Only Take YouTube Videos') : ''"
        compact
        @change="createOnYouTube = $event"
      />
    </FtFlexBox>
    <template #footer>
      <FtFlexBox>
        <FtButton
          theme="primary"
          :label="$t('User Playlists.CreatePlaylistPrompt.Create')"
          :icon="['fas', 'playlist-add']"
          :disabled="playlistPersistenceDisabled || creating"
          @click="createNewPlaylist"
        />
        <FtButton
          :label="$t('User Playlists.Cancel')"
          :icon="['fas', 'xmark']"
          :text-color="null"
          :background-color="null"
          @click="hideCreatePlaylistPrompt"
        />
      </FtFlexBox>
    </template>
  </FtPrompt>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../FtButton/FtButton.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtInput from '../FtInput/FtInput.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'

import store from '../../store/index'
import { isExternalMediaHistoryId } from '../../helpers/externalMediaHistory'

import { showToast } from '../../helpers/utils'
import {
  canCreateYouTubePlaylists,
  createYouTubePlaylistWithVideos,
  isRejectedByYouTube,
  YOUTUBE_REJECTED_PLAYLIST_CHARACTERS
} from '../../helpers/youtube-sync'

// Startup reads the playlists after the first paint, so the list may still be empty.
store.dispatch('ensurePlaylistsLoaded').catch(console.error)

const { t } = useI18n()

const title = computed(() => t('User Playlists.CreatePlaylistPrompt.New Playlist Name'))

/** @type {import('vue').ComputedRef<object[]>} */
const allPlaylists = computed(() => store.getters.getAllPlaylists)

/** @type {import('vue').Ref<string>} */
const playlistName = ref(store.getters.getNewPlaylistVideoObject.title)

const playlistNameBlank = computed(() => {
  return playlistName.value !== '' && playlistName.value.trim() === ''
})

const creating = ref(false)

/**
 * @param {string} name
 */
function isPlaylistNameTaken(name) {
  return name !== '' && allPlaylists.value.some((playlist) => playlist.playlistName === name)
}

// The new playlist joins the list before the prompt finishes closing, so the
// check pauses while the prompt creates it.
const playlistWithNameExists = computed(() => !creating.value && isPlaylistNameTaken(playlistName.value))

const playlistPersistenceDisabled = computed(() => {
  return playlistName.value === '' || playlistNameBlank.value || playlistWithNameExists.value || playlistNameRejectedByYouTube.value
})

const playlistNameInput = useTemplateRef('playlistNameInput')

// With playlist sync on, new playlists go to YouTube unless turned off here.
const youTubeAvailable = canCreateYouTubePlaylists()
// Playlists synced with YouTube only take YouTube videos, so media from other
// sites that the new playlist is for keeps it here.
const youTubeRefusesVideos = youTubeAvailable && [
  ...(store.getters.getNewPlaylistVideoObject.videos ?? []),
  ...(store.getters.getShowAddToPlaylistPrompt ? store.getters.getToBeAddedToPlaylistVideoList : []),
].some(video => isExternalMediaHistoryId(video.videoId))
const createOnYouTube = ref(youTubeAvailable && !youTubeRefusesVideos)
const playlistNameRejectedByYouTube = computed(() => youTubeAvailable && createOnYouTube.value && isRejectedByYouTube(playlistName.value))

const copiesSourcePlaylist = !!store.getters.getNewPlaylistVideoObject.sourcePlaylistId
const addNewSourceVideos = ref(false)

onMounted(() => {
  // Faster to input required playlist name
  nextTick(() => playlistNameInput.value?.focus())
})

/**
 * @param {string} input
 */
function handlePlaylistNameInput(input) {
  const trimmed = input.trim()

  // Need to show message for blank input
  playlistName.value = trimmed === '' ? input : trimmed
}

let promptClosed = false
onUnmounted(() => { promptClosed = true })

async function createNewPlaylist() {
  // It is still possible to attempt to create via pressing enter
  if (playlistPersistenceDisabled.value || creating.value) { return }

  creating.value = true
  // Another prompt can replace the store's payload while playlists load.
  const payload = store.getters.getNewPlaylistVideoObject
  // The name is checked against every playlist, which startup reads after the first paint.
  try {
    await store.dispatch('ensurePlaylistsLoaded')
  } catch (error) {
    console.error(error)
    creating.value = false
    showToast({
      message: t('User Playlists.CreatePlaylistPrompt.Toast["There was an issue with creating the playlist."]'),
      icon: ['fas', 'circle-exclamation'],
    })
    return
  }
  // Closing the prompt meanwhile cancels the creation.
  if (promptClosed) return
  // The prompt stays open to choose another name.
  if (playlistPersistenceDisabled.value || isPlaylistNameTaken(playlistName.value)) {
    creating.value = false
    return
  }

  // Copy any videos handed over by the opener (e.g. the add to playlist dropdown),
  // as they get processed in place and must not be reactive store state
  const initialVideos = (payload.videos ?? [])
    .map((video) => ({ ...video }))

  const playlistObject = {
    playlistName: playlistName.value,
    protected: false,
    description: payload.description || '',
    videos: initialVideos,
  }

  const sourcePlaylistId = payload.sourcePlaylistId
  if (sourcePlaylistId) {
    playlistObject.sourcePlaylistId = sourcePlaylistId
    if (addNewSourceVideos.value) playlistObject.addNewSourceVideos = true
  }

  try {
    const saved = youTubeAvailable && createOnYouTube.value
      ? await createYouTubePlaylistWithVideos(playlistObject)
      : await store.dispatch('addPlaylist', playlistObject)
    if (!saved) throw new Error('Could not save the playlist')
    showToast({
      message: t('User Playlists.CreatePlaylistPrompt.Toast["Playlist {playlistName} has been successfully created."]', {
        playlistName: playlistName.value,
      }),
      icon: ['fac', 'playlist-check'],
    })
  } catch (e) {
    showToast({
      message: t('User Playlists.CreatePlaylistPrompt.Toast["There was an issue with creating the playlist."]'),
      icon: ['fas', 'circle-exclamation'],
    })
    console.error(e)
  } finally {
    // Stays creating while the prompt closes.
    hideCreatePlaylistPrompt()
  }
}

function hideCreatePlaylistPrompt() {
  store.commit('setShowCreatePlaylistPrompt', false)
}
</script>

<style scoped src="./FtCreatePlaylistPrompt.css" />
