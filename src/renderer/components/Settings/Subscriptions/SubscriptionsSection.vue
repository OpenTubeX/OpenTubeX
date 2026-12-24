<template>
  <div class="settingsCategory">
    <div class="subscriptionsPanel">
      <template v-if="activeTab === 'channels'">
        <FtSettingsSection
          :title="t('Settings.Channel Settings.Sections.Feeds Per Channel')"
          :icon="['fas', 'subscriptions']"
        >
          <p class="sectionDescription">
            {{ t('Settings.Channel Settings.Sections.Feeds Per Channel Description') }}
          </p>
          <FtFlexBox>
            <SubscriptionChannelSettings />
          </FtFlexBox>
        </FtSettingsSection>
        <ChannelSettings />
      </template>
      <template v-else>
        <SubscriptionSettings />
        <!-- The platforms the user uses are chosen in General settings -->
        <PlatformSettings v-if="enabledPlatforms.length > 0" />
        <RssFeedSettings v-if="supportsYtDlp" />
        <SubscriptionAdvancedSettings />
      </template>
    </div>
  </div>
</template>

<script setup>
import { useI18n } from 'vue-i18n'

import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import ChannelSettings from './ChannelSettings.vue'
import RssFeedSettings from './RssFeedSettings.vue'
import SubscriptionChannelSettings from './SubscriptionChannelSettings.vue'
import SubscriptionSettings from './SubscriptionSettings.vue'
import SubscriptionAdvancedSettings from './SubscriptionAdvancedSettings.vue'
import PlatformSettings from './PlatformSettings.vue'

// Feed items from other platforms open through yt-dlp
import { supportsYtDlp } from '../../../helpers/ytDlpCapabilities'
import { enabledPlatforms } from '../../../helpers/enabledPlatforms'

defineProps({
  activeTab: {
    type: String,
    default: 'feeds',
    validator: value => ['feeds', 'channels'].includes(value)
  }
})

const { t } = useI18n()
</script>

<style scoped>
/* The tab's sections join the category's grid, so they are spaced like the
   sections of other categories. */
.subscriptionsPanel {
  display: contents;
}

/* Matches the description of Playback per channel */
.sectionDescription {
  margin-block: 0 1em;
  padding-inline: 20px;
  color: var(--secondary-text-color);
  max-inline-size: 700px;
  text-align: center;
}
</style>
