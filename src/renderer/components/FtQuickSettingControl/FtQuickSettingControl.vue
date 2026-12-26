<template>
  <FtToggleSwitch
    v-if="definition.control === 'toggle'"
    :label="label"
    :default-value="value"
    :setting-key="definition.id"
    :disabled="disabled"
    compact
    @change="emitUpdate"
  />
  <FtSelect
    v-else-if="definition.control === 'select'"
    class="quickSelect"
    :placeholder="label"
    :value="value"
    :setting-key="definition.id"
    :select-names="selectNames"
    :select-values="selectValues"
    :option-icons="optionIcons"
    :disabled="disabled"
    @change="emitUpdate"
  />
  <FtSlider
    v-else-if="definition.control === 'slider'"
    :label="label"
    :default-value="value"
    :setting-key="definition.id"
    :min-value="definition.min"
    :max-value="definition.max"
    :step="definition.step"
    :value-extension="definition.extension"
    @change="emitUpdate"
  />
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSelect from '../FtSelect/FtSelect.vue'
import FtSlider from '../FtSlider/FtSlider.vue'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'

import store from '../../store/index'
import { getOptionIcons } from '../../helpers/settingOptionIcons'

const props = defineProps({
  definition: {
    type: Object,
    required: true,
  },
})

const emit = defineEmits(['update'])
const { t } = useI18n()

// Catalog entries use translation keys so the same descriptor stays localized.
// eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
const label = computed(() => t(props.definition.labelKey))
const value = computed(() => (
  props.definition.effectiveValue?.(store.state.settings) ?? store.state.settings[props.definition.id]
))
const disabled = computed(() => props.definition.disabledWhen?.(store.state.settings) ?? false)
// Options whose labels aren't plain translations, such as multipliers, come from `values` and `optionLabels`.
const selectValues = computed(() => props.definition.values ?? Object.keys(props.definition.options))
// eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
const selectNames = computed(() => props.definition.optionLabels?.(t) ?? Object.values(props.definition.options).map(key => t(key)))
// `optionIcons` maps option values to their icons.
const optionIcons = computed(() => props.definition.optionIcons ? getOptionIcons(selectValues.value, props.definition.optionIcons) : [])

function emitUpdate(value) {
  // Switches for non-boolean settings, such as Data Saver Thumbnails, map to `toggleValues`.
  emit('update', props.definition.id, props.definition.toggleValues?.[value ? 1 : 0] ?? value)
}
</script>
