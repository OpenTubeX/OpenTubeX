<template>
  <FtSettingsRow
    :title="t('Settings.Player Settings.Unrestricted Battery Use')"
    :description="t('Tooltips.Player Settings.Unrestricted Battery Use')"
    :icon="['fas', 'battery-charging']"
  >
    <FtToggleSwitch
      :label="t('Settings.Player Settings.Unrestricted Battery Use')"
      hide-label
      :default-value="exempt"
      controlled
      @change="changeAndroidBatteryExemption"
    />
  </FtSettingsRow>
</template>

<script setup>
import { App } from '@capacitor/app'
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'

import { changeAndroidBatteryExemption, getAndroidBackgroundState } from '../../../helpers/androidUi.js'

const { t } = useI18n()
const exempt = ref(false)

async function refresh() {
  exempt.value = (await getAndroidBackgroundState()).batteryExempt
}

// The system's dialog leaves the page visible, so only the activity's resume tells that the user decided.
const resumeListener = App.addListener('resume', refresh)
onMounted(refresh)
onBeforeUnmount(async () => (await resumeListener).remove())
</script>
