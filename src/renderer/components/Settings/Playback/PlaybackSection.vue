<template>
  <div class="settingsCategory">
    <div class="playbackPanel">
      <PlayerSettings
        v-if="activeTab === 'playback' || activeTab === 'player'"
        :tab="activeTab"
      />
      <CaptionSettings v-else-if="activeTab === 'captions'" />
      <ChannelSettings v-else />
    </div>
  </div>
</template>

<script setup>
import CaptionSettings from './CaptionSettings.vue'
import ChannelSettings from './ChannelSettings.vue'
import PlayerSettings from './PlayerSettings.vue'

defineProps({
  activeTab: {
    type: String,
    default: 'playback',
    validator: value => ['playback', 'player', 'captions', 'channels'].includes(value)
  }
})
</script>

<style scoped>
/* The tab's sections join the category's grid, so they are spaced like the
   sections of other categories. */
.playbackPanel {
  display: contents;
}
</style>
