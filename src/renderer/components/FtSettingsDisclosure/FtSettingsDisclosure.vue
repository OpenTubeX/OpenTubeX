<template>
  <details class="settingsDisclosure">
    <summary class="settingsDisclosureSummary">
      <FtIcon
        :icon="['fas', 'angle-down']"
        class="settingsDisclosureIcon"
      />
      {{ title }}
    </summary>
    <div class="settingsDisclosureContent">
      <slot />
    </div>
  </details>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'

defineProps({
  title: {
    type: String,
    required: true
  }
})
</script>

<style scoped src="./FtSettingsDisclosure.css" />
