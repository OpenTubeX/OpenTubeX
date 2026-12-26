<template>
  <FtSettingsSection
    :title="t('Settings.Tab Unloading.Automatically unload tabs')"
    :icon="['fas', 'memory']"
  >
    <div class="settingsRows">
      <FtSettingSwitchRow
        setting="autoUnloadTabs"
        :description="t('Settings.Tab Unloading.Automatic unloading help')"
        :title="t('Settings.Tab Unloading.Automatically unload tabs')"
        :icon="['fas', 'memory']"
      />
      <FtSettingSelectRow
        v-if="store.getters.getAutoUnloadTabs"
        setting="autoUnloadMemoryThreshold"
        :description="t('Settings.Tab Unloading.Memory threshold help')"
        :title="t('Settings.Tab Unloading.Memory threshold')"
        :icon="['fas', 'gauge']"
        :select-values="[10, 20, 30, 40, 50, 60, 70, 80, 90]"
        :select-names="['10%', '20%', '30%', '40%', '50%', '60%', '70%', '80%', '90%']"
      />
      <FtSettingSelectRow
        v-if="store.getters.getAutoUnloadTabs"
        setting="autoUnloadTabPercentage"
        :title="t('Settings.Tab Unloading.Tabs to unload')"
        :icon="['fas', 'horizontal-tabs']"
        :select-values="[10, 25, 50, 75, 100]"
        :select-names="['10%', '25%', '50%', '75%', '100%']"
      />
    </div>
  </FtSettingsSection>
</template>

<script setup>
import { useI18n } from 'vue-i18n'
import store from '../../../store/index'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSettingSelectRow from '../../FtSettingSelectRow/FtSettingSelectRow.vue'
import FtSettingSwitchRow from '../../FtSettingSwitchRow/FtSettingSwitchRow.vue'

const { t } = useI18n()
</script>
