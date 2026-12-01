<template>
  <div class="settingsCategory">
    <div class="advancedPanel">
      <template v-if="activeTab === 'providers'">
        <AlternativeProvidersSettings />
        <ProxySettings v-if="USING_ELECTRON || IS_CAPACITOR" />
        <BufferSettings />
        <YtDlpStreamingSettings v-if="supportsYtDlp" />
      </template>
      <template v-else-if="activeTab === 'external'">
        <ExternalPlayerSettings v-if="USING_ELECTRON" />
        <ExternalSoftwareSettings v-if="USING_ELECTRON || (IS_CAPACITOR && supportsYtDlp)" />
      </template>
      <template v-else>
        <TabUnloadingSettings v-if="USING_ELECTRON || IS_CAPACITOR" />
        <ExperimentalSettings v-if="USING_ELECTRON" />
        <DiagnosticsSettings />
      </template>
    </div>
  </div>
</template>

<script setup>
import TabUnloadingSettings from './TabUnloadingSettings.vue'
import ExperimentalSettings from './ExperimentalSettings.vue'
import DiagnosticsSettings from './DiagnosticsSettings.vue'
import ExternalPlayerSettings from './ExternalPlayerSettings.vue'
import ExternalSoftwareSettings from './ExternalSoftwareSettings.vue'
import AlternativeProvidersSettings from './AlternativeProvidersSettings.vue'
import ProxySettings from './ProxySettings.vue'
import BufferSettings from './BufferSettings.vue'
import YtDlpStreamingSettings from './YtDlpStreamingSettings.vue'
import { supportsYtDlp } from '../../../helpers/ytDlpCapabilities'

const IS_CAPACITOR = !!process.env.IS_CAPACITOR && !process.env.IS_IOS
const USING_ELECTRON = !!process.env.IS_ELECTRON

defineProps({
  activeTab: {
    type: String,
    default: 'providers',
    validator: value => ['providers', 'external', 'system'].includes(value)
  }
})
</script>

<style scoped>
/* The tab's sections join the category's grid, so they are spaced like the
   sections of other categories. */
.advancedPanel {
  display: contents;
}
</style>
