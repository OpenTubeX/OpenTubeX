<template>
  <!-- Options for technical users. Settings search opens it when the setting it looks for is inside. -->
  <FtSettingsDisclosure
    :title="t('Settings.Advanced Options')"
    data-settings-advanced
  >
    <slot />
  </FtSettingsDisclosure>
</template>

<script setup>
import { useI18n } from 'vue-i18n'

import FtSettingsDisclosure from '../FtSettingsDisclosure/FtSettingsDisclosure.vue'

const { t } = useI18n()
</script>
