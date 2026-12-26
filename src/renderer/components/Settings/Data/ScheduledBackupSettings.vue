<template>
  <FtSettingsSection
    class="scheduledBackups"
    :title="t('Settings.Data Settings.Scheduled backups')"
    :icon="['fas', 'clock-rotate-left']"
  >
    <p>{{ t('Settings.Data Settings.Scheduled backup description') }}</p>
    <FtFlexBox class="backupFolderChoice">
      <FtButton
        :label="t('Settings.Data Settings.Choose backup folder')"
        :icon="['fas', 'folder-open']"
        :disabled="choosingFolder"
        @click="chooseFolder"
      />
    </FtFlexBox>
    <p class="backupFolder">
      {{ directory || t('Settings.Data Settings.No backup folder selected') }}
    </p>
    <div class="backupControls">
      <FtToggleSwitch
        :label="t('Settings.Data Settings.Enable scheduled backups')"
        :default-value="enabled"
        controlled
        :disabled="!directory"
        :is-changed="enabled"
        @change="update('scheduledBackupEnabled', $event)"
        @reset="update('scheduledBackupEnabled', DEFAULT_SETTINGS.scheduledBackupEnabled)"
      />
      <FtSelect
        :placeholder="t('Settings.Data Settings.Backup frequency')"
        :icon="['fas', 'clock']"
        :value="String(interval)"
        :select-names="[t('Settings.Data Settings.Daily'), t('Settings.Data Settings.Weekly'), t('Settings.Data Settings.Every 30 days')]"
        :select-values="['1', '7', '30']"
        :is-changed="interval !== DEFAULT_SETTINGS.scheduledBackupInterval"
        @change="update('scheduledBackupInterval', Number($event))"
        @reset="update('scheduledBackupInterval', DEFAULT_SETTINGS.scheduledBackupInterval)"
      />
      <FtSelect
        :placeholder="t('Settings.Data Settings.Backups to keep')"
        :icon="['fas', 'layer-group']"
        :value="String(keepCount)"
        :select-names="['1', '3', '5', '10', '20']"
        :select-values="['1', '3', '5', '10', '20']"
        :is-changed="keepCount !== DEFAULT_SETTINGS.scheduledBackupKeepCount"
        @change="update('scheduledBackupKeepCount', Number($event))"
        @reset="update('scheduledBackupKeepCount', DEFAULT_SETTINGS.scheduledBackupKeepCount)"
      />
    </div>
    <div role="status">
      <p>{{ lastBackup }}</p>
      <p v-if="status.error">
        {{ t('Settings.Data Settings.Scheduled backup failed') }}
      </p>
    </div>
  </FtSettingsSection>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import store from '../../../store/index'
import { DEFAULT_SETTINGS } from '../../../store/modules/settings'
import { formatShortDateTime } from '../../../helpers/dateFormat'
import { showToast } from '../../../helpers/utils'
import { folders } from '../../../platform/folders'
import FtButton from '../../FtButton/FtButton.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'

const { t, locale } = useI18n()
const choosingFolder = ref(false)
const directory = computed(() => store.getters.getScheduledBackupFolderPath)
const enabled = computed(() => store.getters.getScheduledBackupEnabled)
const interval = computed(() => store.getters.getScheduledBackupInterval)
const keepCount = computed(() => store.getters.getScheduledBackupKeepCount)
const status = computed(() => {
  const value = store.getters.getScheduledBackupStatus
  return value?.directory === directory.value ? value : {}
})
const lastBackup = computed(() => status.value.lastBackupAt
  ? t('Settings.Data Settings.Last scheduled backup', {
      date: formatShortDateTime(status.value.lastBackupAt, locale.value, store.getters.getDateFormat, store.getters.getTimeFormat)
    })
  : t('Settings.Data Settings.No scheduled backup yet'))

async function update(key, value) {
  try {
    await store.dispatch(`update${key[0].toUpperCase()}${key.slice(1)}`, value)
  } catch {
    showToast({ message: t('Settings.Data Settings.Unable to write file'), icon: ['fas', 'circle-exclamation'] })
  }
}

async function chooseFolder() {
  choosingFolder.value = true
  try {
    await folders.choose('scheduledBackupFolderPath')
  } catch (error) {
    showToast({ message: `${t('Settings.Data Settings.Unable to write file')}: ${error}`, icon: ['fas', 'circle-exclamation'] })
  } finally {
    choosingFolder.value = false
  }
}
</script>

<style scoped src="./ScheduledBackupSettings.css" />
