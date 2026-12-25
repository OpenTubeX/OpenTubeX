<template>
  <FtSettingsRow
    :title="title"
    :description="description"
    :tooltip="tooltip"
    :icon="icon"
    :performance-impact-key="performanceImpactKey"
  >
    <FtSelect
      v-bind="$attrs"
      hide-label
      :select-names="selectNames ?? listedNames"
      :select-values="selectValues ?? listedValues"
      :placeholder="title"
      :value="value ?? savedValue"
      :setting-key="setting"
      @change="savedValue = $event"
    >
      <template
        v-if="$slots.option"
        #option="option"
      >
        <slot
          name="option"
          v-bind="option"
        />
      </template>
    </FtSelect>
  </FtSettingsRow>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSelect from '../FtSelect/FtSelect.vue'
import FtSettingsRow from '../FtSettingsRow/FtSettingsRow.vue'

import { useSetting } from '../../composables/useSetting'
import { SYNC_SETTING_VALUE_LABELS } from '../../helpers/sync-setting-labels'

// A settings row with a select that shows and saves a setting. Takes the
// other props of FtSelect as attributes. Rows whose changes need more than
// saving the setting build theirs from FtSettingsRow and FtSelect instead.
defineOptions({ inheritAttrs: false })

const props = defineProps({
  // The setting's key, such as `landingPage`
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
  // The options of settings that SYNC_SETTING_VALUE_LABELS doesn't list in full
  selectNames: {
    type: Array,
    default: null
  },
  selectValues: {
    type: Array,
    default: null
  },
  // Shown instead of a saved value that isn't one of the options, for example
  value: {
    type: [String, Number, Array],
    default: null
  }
})

const { t } = useI18n()
const savedValue = useSetting(() => props.setting)

const listedOptions = computed(() => SYNC_SETTING_VALUE_LABELS[props.setting])
const listedValues = computed(() => Object.keys(listedOptions.value))
// eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
const listedNames = computed(() => Object.values(listedOptions.value).map(key => t(key)))
</script>
