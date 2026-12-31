<template>
  <FtPrompt
    autosize
    fixed-layout
    card-class="openFilePrompt"
    :label="t('Local Files.Open File')"
    @click="emit('close')"
  >
    <div class="openFileContent">
      <p class="openFileDescription">
        {{ t('Local Files.Description') }}
      </p>
      <div class="openFileActions">
        <FtButton
          :label="t('Local Files.Choose Files')"
          :icon="['fas', 'file-video']"
          theme="primary"
          @click="requestLocalFiles(() => localFiles.choose())"
        />
        <FtButton
          v-if="localFiles.opensFolders"
          :label="t('Local Files.Open Folder')"
          :icon="['fas', 'folder-open']"
          variant="tonal"
          @click="requestLocalFiles(() => localFiles.choose({ folder: true }))"
        />
      </div>
      <section
        v-if="recentFiles.length > 0"
        class="recentFiles"
      >
        <header class="recentFilesHeader">
          <h3>{{ t('Local Files.Recent Files') }}</h3>
          <FtButton
            variant="text"
            :label="t('Local Files.Clear Recent Files')"
            :icon="['fas', 'trash']"
            @click="clearRecent"
          />
        </header>
        <ul>
          <li
            v-for="file in recentFiles"
            :key="file.id"
          >
            <button
              type="button"
              class="recentFile"
              @click="openLocalFiles([file])"
            >
              <FtIcon
                class="recentFileIcon"
                :icon="['fas', isAudio(file) ? 'music' : 'film']"
              />
              <span class="recentFileText">
                <span
                  class="recentFileName"
                  dir="auto"
                  :title="file.name"
                >{{ getLocalFileTitle(file.name) }}</span>
                <span class="recentFileDetails">{{ describe(file) }}</span>
                <FtLinearProgress
                  v-if="file.position > 0 && file.duration > 0"
                  class="recentFileProgress"
                  flat
                  :value="file.position / file.duration * 100"
                  aria-hidden="true"
                />
              </span>
            </button>
          </li>
        </ul>
      </section>
    </div>
    <template #footer>
      <FtFlexBox>
        <FtButton
          :label="t('Close')"
          :icon="['fas', 'xmark']"
          :text-color="null"
          :background-color="null"
          @click="emit('close')"
        />
      </FtFlexBox>
    </template>
  </FtPrompt>
</template>

<script setup>
import { shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'

import FtButton from '../FtButton/FtButton.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtLinearProgress from '../FtLinearProgress/FtLinearProgress.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import { getLocalMediaMimeType } from '../../../localFiles'
import { formatDurationAsTimestamp } from '../../helpers/durationFormat'
import { formatBytes } from '../../helpers/fileSize'
import { clearRecentLocalFiles, getLocalFileTitle, getRecentLocalFiles, openLocalFiles, requestLocalFiles } from '../../helpers/localFiles'
import { localFiles } from '../../platform/localFiles'
import store from '../../store/index'

const emit = defineEmits(['close'])
const { t } = useI18n()

/** @typedef {import('../../helpers/localFileRecords').LocalFileRecord} LocalFileRecord */

/** @type {import('vue').ShallowRef<LocalFileRecord[]>} */
const recentFiles = shallowRef(getRecentLocalFiles())
// Sync can delete the shown profile, and the main one has other files
watch(() => store.getters.getActiveDataScope, () => emit('close'))

/** @param {LocalFileRecord} file */
const isAudio = file => getLocalMediaMimeType(file.name)?.startsWith('audio/') === true

/** @param {LocalFileRecord} file */
function describe({ size, position, duration }) {
  if (duration === null) return formatBytes(size)
  const length = formatDurationAsTimestamp(duration)
  return [position > 0 ? `${formatDurationAsTimestamp(position)} / ${length}` : length, formatBytes(size)].join(' • ')
}

function clearRecent() {
  recentFiles.value = []
  clearRecentLocalFiles()
}
</script>

<style scoped src="./OpenFilePrompt.css" />
