<template>
  <div class="settingsCategory">
    <YouTubeAccountSettings
      v-if="supportsYouTubeAccount && activeTab === 'youtube-account'"
      hide-title
    />
    <TwitchAccountSettings
      v-else-if="supportsTwitchAccount && isPlatformEnabled('twitch') && activeTab === 'twitch-account'"
      hide-title
    />
    <SyncSettings
      v-else
      :hide-title="supportsYouTubeAccount"
    />
  </div>
</template>

<script setup>
import SyncSettings from '../Sync/SyncSettings.vue'
import TwitchAccountSettings from '../TwitchAccount/TwitchAccountSettings.vue'
import YouTubeAccountSettings from '../YouTubeAccount/YouTubeAccountSettings.vue'
import { supportsYouTubeAccount } from '../../../helpers/youtube-account-state'
import { supportsTwitchAccount } from '../../../helpers/twitchAccount'
import { isPlatformEnabled } from '../../../helpers/enabledPlatforms'

defineProps({
  activeTab: {
    type: String,
    default: 'sync',
    validator: value => ['sync', 'youtube-account', 'twitch-account'].includes(value)
  }
})
</script>
