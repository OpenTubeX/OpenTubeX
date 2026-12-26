<template>
  <div class="settingsCategory">
    <DataSettings v-if="activeTab === 'data'" />
    <StorageSettings v-else />
  </div>
</template>

<script setup>
import DataSettings from './DataSettings.vue'
import StorageSettings from './StorageSettings.vue'

defineProps({
  activeTab: {
    type: String,
    default: 'data',
    validator: value => ['data', 'storage'].includes(value)
  }
})
</script>
