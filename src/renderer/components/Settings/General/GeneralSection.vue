<template>
  <div class="settingsCategory">
    <div class="generalPanel">
      <GeneralSettings :tab="activeTab" />
      <CommentSettings v-if="activeTab === 'browsing'" />
      <TranslationSettings v-if="activeTab === 'language' && SUPPORTS_LOCAL_API" />
      <ContextMenuSearchSettings v-if="activeTab === 'system' && !IS_CAPACITOR" />
    </div>
  </div>
</template>

<script setup>
import ContextMenuSearchSettings from './ContextMenuSearchSettings.vue'
import CommentSettings from './CommentSettings.vue'
import GeneralSettings from './GeneralSettings.vue'
import TranslationSettings from './TranslationSettings.vue'

const IS_CAPACITOR = !!process.env.IS_CAPACITOR
const SUPPORTS_LOCAL_API = !!process.env.SUPPORTS_LOCAL_API

defineProps({
  activeTab: {
    type: String,
    default: 'browsing',
    validator: value => ['browsing', 'language', 'system'].includes(value)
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
