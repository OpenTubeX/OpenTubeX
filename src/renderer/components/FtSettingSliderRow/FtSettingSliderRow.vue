<template>
  <FtSettingsRow
    :title="title"
    :description="description"
    :tooltip="tooltip"
    :icon="icon"
    :performance-impact-key="performanceImpactKey"
  >
    <FtSlider
      v-bind="$attrs"
      hide-label
      :label="title"
      :default-value="value ?? savedValue"
      :setting-key="setting"
      @change="savedValue = $event"
    />
  </FtSettingsRow>
</template>

<script setup>
import FtSettingsRow from '../FtSettingsRow/FtSettingsRow.vue'
import FtSlider from '../FtSlider/FtSlider.vue'

import { useSetting } from '../../composables/useSetting'

// A settings row with a slider that shows and saves a number setting. Takes
// the range and the other props of FtSlider as attributes, and `@input` for a
// preview while dragging. Rows whose changes need more than saving the setting
// build theirs from FtSettingsRow and FtSlider instead.
defineOptions({ inheritAttrs: false })

const props = defineProps({
  // The setting's key, such as `fontSize`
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
  performanceImpactKey: {
    type: String,
    default: ''
  },
  // Shown instead of a saved value that is out of range, for example
  value: {
    type: Number,
    default: null
  }
})

const savedValue = useSetting(() => props.setting)
</script>
