<template>
  <FtSettingsRow
    :title="title"
    :description="description"
    :tooltip="tooltip"
    :icon="icon"
  >
    <FtToggleSwitch
      :label="title"
      hide-label
      :default-value="value"
      :setting-key="setting"
      :disabled="disabled"
      @change="value = $event"
    />
    <template
      v-if="$slots.details"
      #details
    >
      <slot name="details" />
    </template>
  </FtSettingsRow>
</template>

<script setup>
import FtSettingsRow from '../FtSettingsRow/FtSettingsRow.vue'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'

import { useSetting } from '../../composables/useSetting'

// A settings row with a switch that shows and saves a boolean setting.
// Rows whose changes need more than saving the setting build theirs from
// FtSettingsRow and FtToggleSwitch instead.
const props = defineProps({
  // The setting's key, such as `autoplayVideos`
  setting: {
    type: String,
    required: true
  },
  title: {
    type: String,
    required: true
  },
  description: {
    type: String,
    default: ''
  },
  tooltip: {
    type: String,
    default: ''
  },
  icon: {
    type: Array,
    default: null
  },
  disabled: {
    type: Boolean,
    default: false
  }
})

const value = useSetting(() => props.setting)
</script>
