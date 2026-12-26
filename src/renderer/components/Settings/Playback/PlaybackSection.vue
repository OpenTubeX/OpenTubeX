<template>
  <div class="settingsCategory">
    <template v-if="activeTab === 'playback'">
      <PlayerSettings tab="playback" />
      <BufferSettings />
    </template>
    <PlayerSettings
      v-else-if="activeTab === 'controls' || activeTab === 'viewing'"
      :tab="activeTab"
    />
    <CaptionSettings v-else />
  </div>
</template>

<script setup>
import BufferSettings from './BufferSettings.vue'
import CaptionSettings from './CaptionSettings.vue'
import PlayerSettings from './PlayerSettings.vue'

defineProps({
  activeTab: {
    type: String,
    default: 'playback',
    validator: value => ['playback', 'controls', 'viewing', 'captions'].includes(value)
  }
})
</script>
