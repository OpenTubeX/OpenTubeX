<template>
  <div class="settingsCategory">
    <SubscriptionSettings />
    <!-- The platforms the user uses are chosen in General settings -->
    <PlatformSettings v-if="enabledPlatforms.length > 0" />
    <RssFeedSettings v-if="supportsYtDlp" />
    <SubscriptionAdvancedSettings />
  </div>
</template>

<script setup>
import RssFeedSettings from './RssFeedSettings.vue'
import SubscriptionSettings from './SubscriptionSettings.vue'
import SubscriptionAdvancedSettings from './SubscriptionAdvancedSettings.vue'
import PlatformSettings from './PlatformSettings.vue'

// Feed items from other platforms open through yt-dlp
import { supportsYtDlp } from '../../../helpers/ytDlpCapabilities'
import { enabledPlatforms } from '../../../helpers/enabledPlatforms'
</script>
