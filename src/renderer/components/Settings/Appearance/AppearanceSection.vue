<template>
  <div class="settingsCategory">
    <div class="appearancePanel">
      <ThemeSettings v-if="activeTab === 'theme'" />
      <LayoutSettings v-else-if="activeTab === 'layout'" />
      <NavigationSettings v-else-if="activeTab === 'navigation'" />
      <VideoListSettings v-else />
    </div>
  </div>
</template>

<script setup>
import LayoutSettings from './LayoutSettings.vue'
import NavigationSettings from './NavigationSettings.vue'
import ThemeSettings from './ThemeSettings.vue'
import VideoListSettings from './VideoListSettings.vue'

defineProps({
  activeTab: {
    type: String,
    default: 'theme',
    validator: value => ['theme', 'layout', 'navigation', 'video-lists'].includes(value)
  }
})
</script>

<style scoped>
/* The tab's sections join the category's grid, so they are spaced like the
   sections of other categories. */
.appearancePanel {
  display: contents;
}
</style>
