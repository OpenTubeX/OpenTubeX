<template>
  <FtSettingsRow
    :title="t('Settings.General Settings.Google TV Videos.Label')"
    :description="t('Settings.General Settings.Google TV Videos.Description')"
    :tooltip="t('Settings.General Settings.Google TV Videos.Tooltip')"
    :icon="['fas', 'tv']"
  >
    <FtToggleSwitch
      :label="t('Settings.General Settings.Google TV Videos.Label')"
      hide-label
      :default-value="bridge.installed"
      :disabled="!bridge.available"
      controlled
      @change="changeAndroidYouTubeBridge"
    />
  </FtSettingsRow>
</template>

<script setup>
import { App } from '@capacitor/app'
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'

import { changeAndroidYouTubeBridge, getAndroidYouTubeBridge } from '../../../helpers/androidUi.js'

const { t } = useI18n()
const bridge = ref({ installed: false, available: true })

async function refresh() {
  bridge.value = await getAndroidYouTubeBridge()
}

// The app returns from the system's dialogs, whatever the user decided.
const resumeListener = App.addListener('resume', refresh)
onMounted(refresh)
onBeforeUnmount(async () => (await resumeListener).remove())
</script>
