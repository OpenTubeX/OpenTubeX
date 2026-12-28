<template>
  <FtSettingsSection
    :title="$t('Settings.Data Settings.Data Settings')"
    hide-title
  >
    <FtDataScopeNotice />
    <div class="dataHighlights">
      <section class="dataHighlight">
        <span
          class="settingsIconTile dataIcon"
          aria-hidden="true"
        >
          <FtIcon :icon="['fas', 'box-archive']" />
        </span>
        <h4>{{ t('Settings.Data Settings.Complete backup') }}</h4>
        <p class="dataDescription">
          {{ t('Settings.Data Settings.Backup description') }}
          <span class="dataFormats">{{ t('Settings.Data Settings.Import backup formats') }}</span>
        </p>
        <div class="dataActions">
          <FtButton
            v-if="!importOnly"
            variant="filled"
            :label="t('Settings.Data Settings.Export backup')"
            :icon="['fas', 'export']"
            :disabled="backupBusy"
            @click="openBackupExport"
          />
          <FtButton
            :label="t('Settings.Data Settings.Import backup')"
            :icon="['fas', 'import']"
            :disabled="backupBusy"
            @click="selectUnifiedBackup"
          />
        </div>
      </section>
      <section class="dataHighlight">
        <span
          class="settingsIconTile dataIcon"
          aria-hidden="true"
        >
          <FtIcon :icon="['fab', 'youtube']" />
        </span>
        <h4>{{ t('Settings.Data Settings.YouTube Google Takeout') }}</h4>
        <p class="dataDescription">
          {{ t('Settings.Data Settings.Takeout description') }}
        </p>
        <div class="dataActions">
          <FtButton
            :label="t('Settings.Data Settings.Import YouTube Takeout ZIP')"
            :icon="['fas', 'import']"
            :disabled="takeoutBusy"
            @click="selectTakeoutZip"
          />
        </div>
      </section>
    </div>
    <h4 class="groupTitle">
      {{ t('Settings.Data Settings.Individual data') }}
    </h4>
    <div class="dataItems">
      <article
        v-for="item in dataItems"
        :key="item.id"
        class="dataItem"
      >
        <span
          class="settingsIconTile dataIcon"
          aria-hidden="true"
        >
          <FtIcon :icon="item.icon" />
        </span>
        <div class="dataItemTitle">
          <h4>{{ item.title }}</h4>
          <FtTooltip
            v-if="item.tooltip"
            position="top"
            :tooltip="item.tooltip"
          />
        </div>
        <p class="dataDescription">
          {{ item.description }}
        </p>
        <div class="dataActions">
          <FtButton
            :label="t('Settings.Data Settings.Import')"
            :aria-label="item.importLabel"
            :icon="['fas', 'import']"
            @click="item.import"
          />
          <FtButton
            v-if="!importOnly"
            :label="t('Settings.Data Settings.Export')"
            :aria-label="item.exportLabel"
            :icon="['fas', 'export']"
            @click="item.export"
          />
        </div>
      </article>
    </div>
    <p class="center">
      <a
        class="importHelpLink"
        href="https://opentubex.org/docs/importing/"
      >
        {{ $t("Settings.Data Settings.How do I import my subscriptions?") }}
      </a>
    </p>
    <FtSettingsSubpage
      :open="showBackupExport"
      :title="t('Settings.Data Settings.Export backup')"
      :icon="['fas', 'export']"
      @close="showBackupExport = false"
    >
      <div
        class="takeoutSelectionCentered"
        :aria-busy="backupBusy"
      >
        <p>{{ t('Settings.Data Settings.Select export data') }}</p>
        <FtCheckboxList
          v-model="selectedExportSections"
          :labels="backupLabels"
          :values="BACKUP_SECTIONS"
        />
        <FtButton
          :label="t('Settings.Data Settings.Export selected data')"
          :icon="['fas', 'export']"
          :disabled="backupBusy || selectedExportSections.length === 0"
          @click="exportUnifiedBackup"
        />
      </div>
    </FtSettingsSubpage>
    <FtSettingsSubpage
      :open="showBackupImport"
      grow-with-content
      :title="t('Settings.Data Settings.Import backup')"
      :icon="['fas', 'import']"
      @close="closeBackupImport"
    >
      <div
        ref="backupImportContent"
        class="takeoutSelectionCentered takeoutSelectionImport"
        :aria-busy="backupBusy"
      >
        <p>{{ backupFilename }}</p>
        <p>{{ t('Settings.Data Settings.Select backup data') }}</p>
        <FtCheckboxList
          v-model="selectedBackupSections"
          :labels="backupImportLabels"
          :values="backupImportSections"
          :disabled="backupBusy"
        />
        <FtImportPreview
          :rows="backupPreview.filter(row => selectedBackupSections.includes(row.category))"
          :labels="Object.fromEntries(backupImportSections.map((value, index) => [value, backupImportLabels[index]]))"
        />
        <p
          v-if="backupProfileDataCount > 0"
          class="importFormatsHint"
        >
          {{ t('Settings.Data Settings.Backup separate profile data', { count: backupProfileDataCount }, backupProfileDataCount) }}
        </p>
        <FtButton
          v-if="selectedBackupSections.length > 0"
          :label="t('Settings.Data Settings.Import selected data')"
          :icon="['fas', 'import']"
          :disabled="backupBusy"
          @click="importUnifiedBackup"
        />
      </div>
    </FtSettingsSubpage>
    <FtSettingsSubpage
      :open="showTakeoutImport"
      grow-with-content
      :title="t('Settings.Data Settings.Import YouTube Takeout ZIP')"
      :icon="['fas', 'import']"
      @close="closeTakeoutImport"
    >
      <div
        ref="takeoutImportContent"
        class="takeoutSelectionCentered takeoutSelectionImport"
        :aria-busy="takeoutBusy"
      >
        <p>{{ takeoutFilename }}</p>
        <p>{{ t('Settings.Data Settings.Select Takeout data') }}</p>
        <FtCheckboxList
          v-model="selectedTakeoutTypes"
          :labels="takeoutLabels"
          :values="takeoutTypes"
          :disabled="takeoutBusy"
        />
        <FtImportPreview
          :rows="takeoutPreview.filter(row => selectedTakeoutTypes.includes(row.category))"
          :labels="Object.fromEntries(takeoutTypes.map((value, index) => [value, takeoutLabels[index]]))"
        />
        <FtLoader
          v-if="takeoutBusy"
          :tab-loading-indicator="false"
        />
        <FtButton
          v-if="selectedTakeoutTypes.length > 0 && !takeoutPreviewReady"
          :label="t('Settings.Data Settings.Import Preview.Title')"
          :icon="['fas', 'eye']"
          :disabled="takeoutBusy"
          @click="previewSelectedTakeoutData"
        />
        <FtButton
          v-if="takeoutPreviewReady"
          :label="t('Settings.Data Settings.Import selected data')"
          :icon="['fas', 'import']"
          :disabled="takeoutBusy"
          @click="importSelectedTakeoutData"
        />
      </div>
    </FtSettingsSubpage>
    <ExportTypePrompt
      v-if="exportOptions !== null"
      :options="exportOptions"
      @select="runExport"
    />
  </FtSettingsSection>
  <ScheduledBackupSettings v-if="USING_ELECTRON && !importOnly" />
</template>

<script setup>
import { useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'
import FtButton from '../../FtButton/FtButton.vue'
import FtCheckboxList from '../../FtCheckboxList/FtCheckboxList.vue'
import FtSettingsSubpage from '../../FtSettingsSubpage/FtSettingsSubpage.vue'
import ExportTypePrompt from '../../ExportTypePrompt/ExportTypePrompt.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtDataScopeNotice from '../../FtDataScopeNotice/FtDataScopeNotice.vue'
import FtTooltip from '../../FtTooltip/FtTooltip.vue'
import ScheduledBackupSettings from './ScheduledBackupSettings.vue'
import { useScrollClamp } from '../../../composables/useScrollClamp'
import FtImportPreview from '../../FtImportPreview/FtImportPreview.vue'
import FtLoader from '../../FtLoader/FtLoader.vue'
import { useDataTransfer } from '../../../composables/useDataTransfer'
import { BACKUP_SECTIONS } from '../../../helpers/unifiedBackup'

defineProps({
  /** Leaves out exports, scheduled backups, and advanced imports, for onboarding */
  importOnly: {
    type: Boolean,
    default: false
  }
})

/** `busy` reports whether a picked backup or Takeout ZIP is being read or imported */
const emit = defineEmits(['busy'])

const USING_ELECTRON = process.env.IS_ELECTRON
const { t } = useI18n()

const backupImportContent = useTemplateRef('backupImportContent')
const takeoutImportContent = useTemplateRef('takeoutImportContent')
const importSubpageContent = () => (backupImportContent.value ?? takeoutImportContent.value)?.closest('.settingsSubpageContent')
useScrollClamp(() => importSubpageContent()?.closest('.settingsSubpageScroll'), importSubpageContent)

const {
  dataItems,
  backupBusy,
  showBackupImport,
  showBackupExport,
  selectedExportSections,
  backupFilename,
  backupPreview,
  selectedBackupSections,
  backupLabels,
  backupImportSections,
  backupImportLabels,
  backupProfileDataCount,
  openBackupExport,
  closeBackupImport,
  exportUnifiedBackup,
  selectUnifiedBackup,
  importUnifiedBackup,
  showTakeoutImport,
  takeoutBusy,
  takeoutFilename,
  takeoutPreview,
  selectedTakeoutTypes,
  takeoutPreviewReady,
  takeoutTypes,
  takeoutLabels,
  closeTakeoutImport,
  selectTakeoutZip,
  previewSelectedTakeoutData,
  importSelectedTakeoutData,
  exportOptions,
  runExport,
} = useDataTransfer()

watch(() => backupBusy.value || takeoutBusy.value, busy => emit('busy', busy))
</script>

<style scoped src="../../FtSettingsRow/settingsIconTile.css" />
<style scoped src="./DataSettings.css" />
