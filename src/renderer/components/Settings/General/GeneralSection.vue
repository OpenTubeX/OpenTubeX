<template>
  <div class="settingsCategory">
    <div class="generalPanel">
      <template v-if="activeTab === 'tabs'">
        <TabSettings />
        <TabUnloadingSettings v-if="USING_ELECTRON || IS_ANDROID" />
      </template>
      <NotificationSettings v-else-if="activeTab === 'notifications'" />
      <template v-else>
        <GeneralSettings :tab="activeTab" />
        <TranslationSettings v-if="activeTab === 'language' && SUPPORTS_LOCAL_API" />
        <ContextMenuSearchSettings v-if="activeTab === 'behavior' && !IS_CAPACITOR" />
      </template>
    </div>
  </div>
</template>

<script setup>
import ContextMenuSearchSettings from './ContextMenuSearchSettings.vue'
import GeneralSettings from './GeneralSettings.vue'
import NotificationSettings from './NotificationSettings.vue'
import TabSettings from './TabSettings.vue'
import TabUnloadingSettings from './TabUnloadingSettings.vue'
import TranslationSettings from './TranslationSettings.vue'

const IS_ANDROID = !!process.env.IS_ANDROID
const IS_CAPACITOR = !!process.env.IS_CAPACITOR
const USING_ELECTRON = !!process.env.IS_ELECTRON
const SUPPORTS_LOCAL_API = !!process.env.SUPPORTS_LOCAL_API

defineProps({
  activeTab: {
    type: String,
    default: 'behavior',
    validator: value => ['behavior', 'tabs', 'notifications', 'language'].includes(value)
  }
})
</script>

<style scoped>
/* The tab's sections join the category's grid, so they are spaced like the
   sections of other categories. */
.generalPanel {
  display: contents;
}
</style>
