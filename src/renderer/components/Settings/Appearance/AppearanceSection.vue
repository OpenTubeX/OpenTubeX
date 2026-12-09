<template>
  <div class="settingsCategory">
    <div class="appearancePanel">
      <ThemeSettings v-if="activeTab === 'theme'" />
      <LayoutSettings v-else-if="activeTab === 'layout'" />
      <ContentAppearanceSettings v-else />
    </div>
  </div>
</template>

<script setup>
import ContentAppearanceSettings from './ContentAppearanceSettings.vue'
import LayoutSettings from './LayoutSettings.vue'
import ThemeSettings from './ThemeSettings.vue'

defineProps({
  activeTab: {
    type: String,
    default: 'theme',
    validator: value => ['theme', 'layout', 'content'].includes(value)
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
