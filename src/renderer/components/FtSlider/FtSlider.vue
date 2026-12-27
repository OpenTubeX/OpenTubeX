<template>
  <label
    class="pure-material-slider"
    :class="{ labelHidden: hideLabel }"
    :for="id"
    :data-setting-key="settingKey || undefined"
  >
    <span class="labelRow">
      <span class="labelMain">
        <span class="labelContent">
          <I18nT
            v-if="!hideLabel"
            keypath="Display Label"
            tag="span"
            class="label"
            scope="global"
          >
            <template #label>{{ label }}</template>
            <template #value>
              <span
                class="value"
                :data-width-value="widestValue"
                :data-width-label="minValueLabel || null"
              >
                <span
                  v-if="showsMinValueLabel"
                  class="valueText"
                >{{ minValueLabel }}</span>
                <span
                  v-else
                  class="valueText"
                >
                  <span class="valueNumber">{{ displayValue }}</span>{{ valueExtension }}
                </span>
              </span>
            </template>
          </I18nT>
          <!-- Beside a visible title, such as a settings row's, the slider
               shows only its value and keeps its label for assistive technology. -->
          <span
            v-else
            class="label"
          >
            <I18nT
              keypath="Display Label"
              tag="span"
              class="visuallyHidden"
              scope="global"
            >
              <template #label>{{ label }}</template>
              <template #value>{{ showsMinValueLabel ? minValueLabel : `${displayValue}${valueExtension ?? ''}` }}</template>
            </I18nT>
            <span
              class="value"
              :data-width-value="widestValue"
              :data-width-label="minValueLabel || null"
              aria-hidden="true"
            >
              <span
                v-if="showsMinValueLabel"
                class="valueText"
              >{{ minValueLabel }}</span>
              <span
                v-else
                class="valueText"
              >
                <span class="valueNumber">{{ displayValue }}</span>{{ valueExtension }}
              </span>
            </span>
          </span>
        </span>
        <span class="sliderIndicators">
          <FtTooltip
            v-if="tooltip !== ''"
            class="selectTooltip"
            :tooltip="tooltip"
          />
          <FtSyncedSettingIndicator
            :setting-key="settingKey"
            :is-changed="isChanged"
            @reset="emit('reset')"
          />
        </span>
      </span>
      <!-- Beside a visible title, the title shows the badges instead. -->
      <FtPerformanceImpact
        v-if="!hideLabel"
        :setting-key="settingKey"
      />
      <FtNewSettingBadge
        v-if="!hideLabel"
        :setting-key="settingKey"
      />
    </span>
    <span
      class="sliderControl"
      :style="{ '--slider-progress': `${progress}%`, '--slider-fraction': progress / 100 }"
    >
      <span
        class="sliderTrack activeTrack"
        aria-hidden="true"
      />
      <span
        class="sliderTrack inactiveTrack"
        aria-hidden="true"
      />
      <input
        :id="id"
        v-model.number="currentValue"
        v-touch-range
        class="input"
        :disabled="disabled"
        type="range"
        :min="minValue"
        :max="maxValue"
        :step="step"
        :aria-describedby="describedBy"
        @input="input"
        @change="change"
      >
    </span>
  </label>
</template>

<script setup>
import { vTouchRange } from '../../helpers/touchRange'
import { computed, inject, ref, useId, watch } from 'vue'
import { Translation as I18nT } from 'vue-i18n'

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
    type: Number,
    required: true
  },
  minValue: {
    type: Number,
    required: true
  },
  maxValue: {
    type: Number,
    required: true
  },
  step: {
    type: Number,
    required: true
  },
  valueExtension: {
    type: String,
    default: null
  },
  // Shown instead of the minimum value when it turns the setting off or makes it automatic
  minValueLabel: {
    type: String,
    default: ''
  },
  disabled: {
    type: Boolean,
    default: false
  },
  // Shows only the value, for sliders beside a visible title such as a settings row's
  hideLabel: {
    type: Boolean,
    default: false
  },
  tooltip: {
    type: String,
    default: ''
  },
  settingKey: {
    type: String,
    default: ''
  },
  isChanged: {
    type: Boolean,
    default: null
  }
})

const emit = defineEmits(['change', 'input', 'reset'])

const id = useId()
// A slider in a settings row is also described by the row's description.
const rowDescriptionId = inject(SETTINGS_ROW_DESCRIPTION_ID, null)
useSettingsRowControl(() => props.hideLabel ? { settingKey: props.settingKey } : null)
const describedBy = computed(() => rowDescriptionId?.value || undefined)
const currentValue = ref(props.defaultValue)

const progress = computed(() => {
  const range = props.maxValue - props.minValue
  return range > 0 ? Math.max(0, Math.min(100, (currentValue.value - props.minValue) / range * 100)) : 0
})

// Apply new bounds before the value, or a range input clamps it to the old max.
watch(() => props.defaultValue, (value) => {
  if (currentValue.value !== value) {
    currentValue.value = value
  }
}, { flush: 'post' })

const valuePrecision = computed(() => {
  const [coefficient, exponent = '0'] = String(props.step).split('e')
  return Math.max(0, (coefficient.split('.')[1]?.length ?? 0) - Number(exponent))
})

const showsMinValueLabel = computed(() => props.minValueLabel !== '' && currentValue.value === props.minValue)

const displayValue = computed(() => currentValue.value.toFixed(valuePrecision.value))

// Reserve room for the complete value and unit, without spacing them apart.
const widestValue = computed(() => {
  const min = props.minValue.toFixed(valuePrecision.value)
  const max = props.maxValue.toFixed(valuePrecision.value)
  return `${min.length > max.length ? min : max}${props.valueExtension ?? ''}`
})

function change() {
  emit('change', currentValue.value)
}

/**
 * @param {Event} event
 */
function input(event) {
  emit('input', event.target.valueAsNumber)
}

</script>
<style scoped src="./FtSlider.css" />
