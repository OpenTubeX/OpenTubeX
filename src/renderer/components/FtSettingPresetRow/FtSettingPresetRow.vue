<template>
  <FtSettingsRow
    :title="title"
    :description="description"
    :icon="icon"
  >
    <FtSelect
      hide-label
      :placeholder="title"
      :value="requestedPreset ?? preset"
      :select-names="presetNames"
      :select-values="presetValues"
      :sync-setting-keys="settingKeys"
      :is-changed="preset !== defaultPreset"
      @change="applyPreset"
      @reset="applyPreset(defaultPreset)"
    />
  </FtSettingsRow>
</template>

<script setup>
import { computed, ref } from 'vue'

import FtSelect from '../FtSelect/FtSelect.vue'
import FtSettingsRow from '../FtSettingsRow/FtSettingsRow.vue'

import store from '../../store/index'
import { findSettingPreset, getSettingPresetChanges, queueSettingPresetApply } from '../../helpers/settingPresets'

const props = defineProps({
  title: {
    type: String,
    required: true
  },
  description: {
    type: String,
    default: ''
  },
  icon: {
    type: Array,
    default: null
  },
  /**
   * The settings each choice sets, by preset name, in the order they are offered
   * @type {import('vue').PropType<import('../../helpers/settingPresets').SettingPresets>}
   */
  presets: {
    type: Object,
    required: true
  },
  /** Names of the presets, and of `custom` for values that match none of them */
  names: {
    type: Object,
    required: true
  },
  defaultPreset: {
    type: String,
    default: 'off'
  }
})

/** @param {string} key */
function read(key) {
  return store.getters[`get${key[0].toUpperCase()}${key.slice(1)}`]
}

const settingKeys = computed(() => [...new Set(Object.values(props.presets).flatMap(Object.keys))])

const preset = computed(() => findSettingPreset(props.presets, read))

// Custom is only an option while the values match no preset, as picking it changes nothing.
const presetValues = computed(() => {
  const values = Object.keys(props.presets)
  return preset.value === 'custom' ? [...values, 'custom'] : values
})

const presetNames = computed(() => presetValues.value.map(value => props.names[value]))

/** The latest choice while its settings are still being saved */
const requestedPreset = ref(null)
let latestRequest = 0

/** @param {string} name */
function applyPreset(name) {
  const values = props.presets[name]
  if (values === undefined) return

  requestedPreset.value = name
  const request = ++latestRequest
  // A choice still queued when the profile changes would edit the new profile.
  const profileId = store.getters.getActiveProfile?._id
  const apply = queueSettingPresetApply(async () => {
    if (store.getters.getActiveProfile?._id !== profileId) return
    await Promise.all(getSettingPresetChanges(values, read).map(([key, value]) => (
      store.dispatch(`update${key[0].toUpperCase()}${key.slice(1)}`, value)
    )))
  })
  apply.finally(() => {
    if (request === latestRequest) requestedPreset.value = null
  })
}
</script>
