<template>
  <div
    class="switch-ctn"
    :data-setting-key="settingKey || undefined"
    :class="{
      compact,
      trailing,
      labelHidden: hideLabel,
      inSettingsRow,
      disabled: disabled,
      containsTooltip: tooltip.length > 0
    }"
  >
    <input
      :id="id"
      v-model="currentValue"
      type="checkbox"
      name="set-name"
      class="switch-input"
      :checked="currentValue"
      :indeterminate="indeterminate"
      :aria-checked="indeterminate ? 'mixed' : undefined"
      :aria-describedby="describedBy"
      :disabled="disabled"
      @change="change"
    >
    <label
      :for="id"
      class="switch-label"
    >
      <span class="switch-label-main">
        <!-- The icons flow inline after the text, so they follow the last
             word when the label wraps. Only beside a trailing switch's track
             can they move to a line of their own. -->
        <span
          class="switch-label-text"
          :class="{ hasLeadingIcon: icon !== null }"
        >
          <FtIcon
            v-if="icon !== null"
            class="switch-label-leading-icon"
            :icon="icon"
          />
          <span
            class="switch-label-name"
            :class="{ visuallyHidden: hideLabel }"
          >{{ labelParts.start }}</span>
          <span class="switch-label-end">
            <span
              class="switch-label-name"
              :class="{ visuallyHidden: hideLabel }"
            >{{ labelParts.end }}</span>
            <span class="switch-label-icons">
              <FtTooltip
                v-if="tooltip !== ''"
                class="selectTooltip"
                :position="tooltipPosition"
                :tooltip="tooltip"
              />
              <FtSyncedSettingIndicator
                :setting-key="settingKey"
                :setting-keys="syncSettingKeys"
                :is-changed="isChanged"
                :disabled="disabled"
                @reset="emit('reset')"
              />
            </span>
          </span>
          <!-- Hidden from the label's name, which stays short, and read as
               the switch's description instead. -->
          <span
            v-if="description"
            :id="descriptionId"
            class="switch-label-description"
            aria-hidden="true"
          >
            {{ description }}
          </span>
          <span
            class="switch-thumb"
            aria-hidden="true"
          >
            <FtIcon :icon="['fas', currentValue && !indeterminate ? 'check' : 'minus']" />
          </span>
        </span>
      </span>
      <template v-if="!hasRowBadges">
        <FtPerformanceImpact :setting-key="performanceImpactKey || settingKey" />
        <FtNewSettingBadge :setting-key="settingKey" />
      </template>
    </label>
  </div>
</template>

<script setup>
import { computed, inject, nextTick, ref, useId, watch } from 'vue'
import { FtIcon } from '@opentubex/icons'

import FtTooltip from '../FtTooltip/FtTooltip.vue'
import FtNewSettingBadge from '../FtNewSettingBadge/FtNewSettingBadge.vue'
import FtPerformanceImpact from '../FtPerformanceImpact/FtPerformanceImpact.vue'
import FtSyncedSettingIndicator from '../FtSyncedSettingIndicator/FtSyncedSettingIndicator.vue'
import { SETTINGS_ROW_DESCRIPTION_ID, useSettingsRowControl } from '../FtSettingsRow/settingsRowContext'

const props = defineProps({
  label: {
    type: String,
    required: true
  },
  defaultValue: {
    type: Boolean,
    default: false
  },
  controlled: {
    type: Boolean,
    default: false
  },
  indeterminate: {
    type: Boolean,
    default: false
  },
  compact: {
    type: Boolean,
    default: false
  },
  // Keeps the label for assistive technology only, for a switch whose name
  // is shown by a control beside it
  hideLabel: {
    type: Boolean,
    default: false
  },
  trailing: {
    type: Boolean,
    default: false
  },
  disabled: {
    type: Boolean,
    default: false
  },
  tooltip: {
    type: String,
    default: ''
  },
  // A short line under the label that explains the setting
  description: {
    type: String,
    default: ''
  },
  // Icon before the label, such as the icon of the control the setting shows
  icon: {
    type: Array,
    default: null
  },
  tooltipPosition: {
    type: String,
    default: 'bottom-left'
  },
  settingKey: {
    type: String,
    default: ''
  },
  // Synced setting keys for a switch outside the settings, which has no `settingKey`
  syncSettingKeys: {
    type: Array,
    default: () => []
  },
  // Performance impact key for a switch that is not backed by a setting, which has no `settingKey`
  performanceImpactKey: {
    type: String,
    default: ''
  },
  // For a switch whose changes need more than a store update, such as a
  // restart prompt: shows the reset button, which emits `reset` instead.
  isChanged: {
    type: Boolean,
    default: null
  },
})

const emit = defineEmits(['change', 'reset'])

const id = useId()
const descriptionId = `${id}-description`
const rowDescriptionId = inject(SETTINGS_ROW_DESCRIPTION_ID, null)
const inSettingsRow = rowDescriptionId !== null
// In a settings row, the badges sit beside the row's title instead.
const hasRowBadges = useSettingsRowControl(() => ({ settingKey: props.performanceImpactKey || props.settingKey, isSwitch: true }))
const describedBy = computed(() => [props.description ? descriptionId : null, rowDescriptionId?.value].filter(Boolean).join(' ') || undefined)

const currentValue = ref(props.defaultValue)

watch(() => props.defaultValue, (value) => {
  currentValue.value = value
})

function change(event) {
  const value = currentValue.value
  if (props.controlled) {
    currentValue.value = props.defaultValue
    // Vue leaves the checkbox as the user set it when it ends up with the value it rendered last.
    nextTick(() => { event.target.checked = currentValue.value })
  }
  emit('change', value)
}

/**
 * The last word stays on one line with the icons after it. A label without
 * spaces, such as a Chinese or Japanese one, stays whole and wraps inside
 * that box when it does not fit.
 */
const labelParts = computed(() => {
  const match = props.label.match(/^(.*\s)(\S+)$/s)
  return match ? { start: match[1], end: match[2] } : { start: '', end: props.label }
})
</script>

<style scoped lang="scss" src="./FtToggleSwitch.scss" />
