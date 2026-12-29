<template>
  <div class="pure-checkbox filter">
    <h3
      v-if="title !== ''"
      class="checkboxTitle"
    >
      {{ title }}
      <FtNewSettingBadge :setting-key="settingKey" />
      <FtTooltip
        v-if="tooltip !== ''"
        class="checkboxTooltip"
        :tooltip="tooltip"
      />
      <FtSyncedSettingIndicator
        :setting-key="settingKey"
        :setting-keys="syncSettingKeys"
        :is-changed="isChanged"
        @reset="emit('reset')"
      />
    </h3>
    <template
      v-for="(label, index) in labels"
      :key="values[index]"
    >
      <input
        :id="id + values[index]"
        :name="id"
        :value="values[index]"
        :checked="isChecked(values[index])"
        :disabled="isDisabled(values[index]) || lockedValues.includes(values[index])"
        :indeterminate="!isDisabled(values[index]) && indeterminateValues.includes(values[index])"
        class="checkbox"
        type="checkbox"
        @change="toggle(values[index], $event.target.checked)"
      >
      <label
        :for="id + values[index]"
      >
        <span
          class="checkboxStateLayer"
          aria-hidden="true"
        />
        <span
          class="checkboxLabelText"
          :class="{ visuallyHidden: hideLabels }"
        >{{ label }}</span>
      </label>
    </template>
  </div>
</template>

<script setup>
import { useId } from 'vue'

import FtNewSettingBadge from '../FtNewSettingBadge/FtNewSettingBadge.vue'
import FtTooltip from '../FtTooltip/FtTooltip.vue'
import FtSyncedSettingIndicator from '../FtSyncedSettingIndicator/FtSyncedSettingIndicator.vue'

const id = useId()

const props = defineProps({
  title: {
    type: String,
    default: ''
  },
  labels: {
    type: Array,
    required: true
  },
  values: {
    type: Array,
    required: true
  },
  /** Leaves the labels to screen readers, where the text beside a box already names it */
  hideLabels: {
    type: Boolean,
    default: false
  },
  disabled: {
    type: Boolean,
    default: false
  },
  disabledValues: {
    type: Array,
    default: () => []
  },
  /** Options that keep their state but can't be changed, such as the last one a list needs */
  lockedValues: {
    type: Array,
    default: () => []
  },
  indeterminateValues: {
    type: Array,
    default: () => []
  },
  /** Explains the whole list, shown beside its title */
  tooltip: {
    type: String,
    default: ''
  },
  settingKey: {
    type: String,
    default: ''
  },
  // Synced setting keys for a list whose options are separate settings, which has no `settingKey`
  syncSettingKeys: {
    type: Array,
    default: () => []
  },
  isChanged: {
    type: Boolean,
    default: null
  },
})

const emit = defineEmits(['reset'])

const modelValue = defineModel({ type: Array, required: true })

/**
 * @param {string} value
 */
function isDisabled(value) {
  return props.disabled || props.disabledValues.includes(value)
}

/**
 * @param {string} value
 */
function isChecked(value) {
  // A disabled option always renders unchecked, even if it's still stored in the model
  return !isDisabled(value) && modelValue.value.includes(value)
}

/**
 * @param {string} value
 * @param {boolean} checked
 */
function toggle(value, checked) {
  const next = new Set(modelValue.value)
  if (checked) {
    next.add(value)
  } else {
    next.delete(value)
  }
  modelValue.value = [...next]
}
</script>

<style scoped src="./FtCheckboxList.css" />
