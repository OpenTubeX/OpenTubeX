<template>
  <!-- Settings search opens it when the setting it looks for is inside. -->
  <details
    class="advancedSettings"
    data-settings-advanced
  >
    <summary class="advancedSettingsSummary">
      <FtIcon
        :icon="['fas', 'angle-down']"
        class="advancedSettingsIcon"
        aria-hidden="true"
      />
      {{ t('Settings.Advanced Options') }}
    </summary>
    <div class="advancedSettingsContent">
      <slot />
    </div>
  </details>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
</script>

<style scoped src="./FtAdvancedSettings.css" />
