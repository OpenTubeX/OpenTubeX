<template>
  <fieldset class="filterChips">
    <legend class="filterChipsTitle">
      {{ title }}
    </legend>
    <div class="filterChipList">
      <!-- Native radios and checkboxes keep arrow key navigation within
           single-choice sets and announce each chip's state. -->
      <label
        v-for="(label, index) in labels"
        :key="values[index]"
        class="filterChip"
        :class="{ hasIcon: !!icons[index] }"
      >
        <input
          class="filterChipInput"
          :type="multiple ? 'checkbox' : 'radio'"
          :name="id"
          :value="values[index]"
          :checked="isSelected(values[index])"
          @change="select(values[index], $event.target.checked)"
        >
        <!-- A check mark replaces the leading icon of a selected chip -->
        <FtIcon
          class="filterChipCheck"
          :icon="['fas', 'check']"
          aria-hidden="true"
        />
        <FtIcon
          v-if="icons[index]"
          class="filterChipIcon"
          :icon="icons[index]"
          aria-hidden="true"
        />
        <span class="filterChipLabel">{{ label }}</span>
      </label>
    </div>
  </fieldset>
</template>

<script setup>
import { useId } from 'vue'
import { FtIcon } from '@opentubex/icons'

const id = useId()

const props = defineProps({
  title: {
    type: String,
    required: true
  },
  labels: {
    type: Array,
    required: true
  },
  values: {
    type: Array,
    required: true
  },
  /** Leading icons, parallel to the labels. Chips without one show only their label. */
  icons: {
    type: Array,
    default: () => []
  },
  /** Checkboxes with an array model instead of radios with a string model */
  multiple: {
    type: Boolean,
    default: false
  }
})

/** @type {import('vue').ModelRef<string | string[]>} */
const modelValue = defineModel({ type: [String, Array], required: true })

/**
 * @param {string} value
 */
function isSelected(value) {
  return props.multiple ? modelValue.value.includes(value) : modelValue.value === value
}

/**
 * @param {string} value
 * @param {boolean} checked
 */
function select(value, checked) {
  if (!props.multiple) {
    modelValue.value = value
  } else if (checked) {
    modelValue.value = [...modelValue.value, value]
  } else {
    modelValue.value = modelValue.value.filter(item => item !== value)
  }
}
</script>

<style scoped src="./FtFilterChips.css" />
