<template>
  <div class="settingsCategory">
    <DownloadSettings v-if="supportsYtDlp" />
    <ThumbnailSavingSettings />
  </div>
</template>

<script setup>
import DownloadSettings from './DownloadSettings.vue'
import ThumbnailSavingSettings from './ThumbnailSavingSettings.vue'
import { supportsYtDlp } from '../../../helpers/ytDlpCapabilities'
</script>
