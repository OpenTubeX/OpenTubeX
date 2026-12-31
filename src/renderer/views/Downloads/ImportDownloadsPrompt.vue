<template>
  <FtPrompt
    autosize
    :label="t('Downloads.Import From App.Title')"
    @click="emit('close')"
  >
    <div class="importDownloads">
      <p class="importDescription">
        {{ t('Downloads.Import From App.Description') }}
      </p>
      <div class="importFiles">
        <div class="importFile">
          <FtButton
            class="importButton"
            variant="tonal"
            :label="view.backup.label"
            :icon="['fas', 'file-arrow-down']"
            :disabled="view.busy"
            @click="importer.chooseBackup"
          />
          <span
            v-if="view.backup.name"
            class="importName"
            :title="view.backup.name"
            dir="auto"
          >{{ view.backup.name }}</span>
          <p
            v-if="view.backup.error"
            class="importError"
            role="alert"
          >
            {{ view.backup.error }}
          </p>
        </div>
        <div class="importFile">
          <FtButton
            class="importButton"
            variant="tonal"
            :label="view.folder.label"
            :icon="['fas', 'folder-open']"
            :disabled="!view.canChooseFolder"
            @click="importer.chooseFolder"
          />
          <span
            v-if="view.folder.name"
            class="importName"
            :title="view.folder.name"
            dir="auto"
          >{{ view.folder.name }}</span>
        </div>
      </div>
      <ul
        v-if="view.summary.length > 0"
        class="importSummary"
        role="status"
      >
        <li
          v-for="line in view.summary"
          :key="line"
        >
          {{ line }}
        </li>
      </ul>
      <FtFlexBox>
        <FtButton
          :label="t('Settings.Data Settings.Import')"
          :icon="['fas', 'plus']"
          :disabled="!view.canImport"
          theme="primary"
          @click="runImport"
        />
        <FtButton
          :label="t('Cancel')"
          :icon="['fas', 'xmark']"
          :text-color="null"
          :background-color="null"
          @click="emit('close')"
        />
      </FtFlexBox>
    </div>
  </FtPrompt>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../../components/FtButton/FtButton.vue'
import FtFlexBox from '../../components/ft-flex-box/ft-flex-box.vue'
import FtPrompt from '../../components/FtPrompt/FtPrompt.vue'
import { createDownloadImport } from '../../helpers/downloadImport'

const emit = defineEmits(['close'])
const { t } = useI18n()
const importer = createDownloadImport(t)
const view = computed(() => importer.view())

async function runImport() {
  if (await importer.import()) emit('close')
}
</script>

<style scoped>
.importDownloads {
  display: grid;
  gap: 16px;
  inline-size: min(460px, 75vi);
  margin-inline: auto;
  text-align: center;
}

.importDescription,
.importError {
  margin: 0;
}

.importDescription {
  color: var(--secondary-text-color);
}

.importFiles {
  display: grid;
  gap: 12px;
}

.importFile {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  min-inline-size: 0;
}

.importButton {
  margin: 0;
}

.importName {
  max-inline-size: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.importError {
  color: var(--error-text-color);
}

.importSummary {
  display: grid;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
