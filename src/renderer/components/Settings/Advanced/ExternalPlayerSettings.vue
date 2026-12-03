<template>
  <FtSettingsSection
    :title="$t('Settings.External Player Settings.External Player Settings')"
    :icon="['fas', 'external-player']"
  >
    <div class="settingsRows">
      <FtSettingsRow
        :tooltip="$t('Tooltips.External Player Settings.External Player')"
        :title="$t('Settings.External Player Settings.External Player')"
        :icon="['fas', 'external-player']"
      >
        <FtSelect
          hide-label
          :placeholder="$t('Settings.External Player Settings.External Player')"
          :value="externalPlayer"
          setting-key="externalPlayer"
          :select-names="externalPlayerNames"
          :select-values="externalPlayerValues"
          @change="updateExternalPlayer"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="externalPlayer !== ''"
        :description="$t('Tooltips.External Player Settings.Ignore Warnings')"
        :title="$t('Settings.External Player Settings.Ignore Unsupported Action Warnings')"
        :icon="['fas', 'triangle-exclamation']"
      >
        <FtToggleSwitch
          :label="$t('Settings.External Player Settings.Ignore Unsupported Action Warnings')"
          hide-label
          :default-value="externalPlayerIgnoreWarnings"
          setting-key="externalPlayerIgnoreWarnings"
          @change="updateExternalPlayerIgnoreWarnings"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="externalPlayer !== ''"
        :description="$t('Tooltips.External Player Settings.Ignore Default Arguments')"
        :title="$t('Settings.External Player Settings.Ignore Default Arguments')"
        :icon="['fas', 'terminal']"
      >
        <FtToggleSwitch
          :label="$t('Settings.External Player Settings.Ignore Default Arguments')"
          hide-label
          :default-value="externalPlayerIgnoreDefaultArgs"
          setting-key="externalPlayerIgnoreDefaultArgs"
          @change="updateExternalPlayerIgnoreDefaultArgs"
        />
      </FtSettingsRow>
    </div>
    <template
      v-if="externalPlayer !== ''"
    >
      <FtFlexBox
        class="settingsFlexStart460px"
      >
        <FtPathPicker
          :label="$t('Settings.External Player Settings.Custom External Player Executable')"
          :placeholder="defaultExecutable"
          :value="externalPlayerExecutable"
          :tooltip="$t('Tooltips.External Player Settings.Custom External Player Executable')"
          @browse="chooseExternalPlayerExecutable"
          @clear="store.dispatch('updateExternalPlayerExecutable', '')"
        />
      </FtFlexBox>
      <FtFlexBox>
        <FtInputTags
          :label="$t('Settings.External Player Settings.Custom External Player Arguments')"
          :entry-label="t('Form Inputs.Add Argument')"
          :tag-name-placeholder="t('Form Inputs.Example', { example: '--fullscreen' })"
          :tag-list="externalPlayerCustomArgs"
          :tooltip="externalPlayerCustomArgsTooltip"
          :show-tags="showAddedExternalPlayerCustomArgs"
          setting-key="externalPlayerCustomArgs"
          @change="handleExternalPlayerCustomArgs"
          @toggle-show-tags="handleAddedExternalPayerCustomArgs"
        />
      </FtFlexBox>
    </template>
  </FtSettingsSection>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtPathPicker from '../../FtPathPicker/FtPathPicker.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtInputTags from '../../FtInputTags/FtInputTags.vue'

import store from '../../../store/index'

const { t } = useI18n()

/** @type {import('vue').ComputedRef<string>} */
const externalPlayer = computed(() => store.getters.getExternalPlayer)

/** @type {import('vue').ComputedRef<string[]>} */
const externalPlayerNames = computed(() => {
  return store.getters.getExternalPlayerNames.map((name) => {
    return name === 'None'
      ? t('Settings.External Player Settings.Players.None.Name')
      : name
  })
})

/** @type {import('vue').ComputedRef<string[]>} */
const externalPlayerValues = computed(() => store.getters.getExternalPlayerValues)

/** @type {import('vue').ComputedRef<string>} */
const externalPlayerExecutable = computed(() => store.getters.getExternalPlayerExecutable)

/** @type {import('vue').ComputedRef<string>} */
const defaultExecutable = computed(() => store.getters.getExternalPlayerCmdArguments[externalPlayer.value]?.defaultExecutable ?? '')

/** @type {import('vue').ComputedRef<boolean>} */
const externalPlayerIgnoreWarnings = computed(() => store.getters.getExternalPlayerIgnoreWarnings)

/** @type {import('vue').ComputedRef<boolean>} */
const externalPlayerIgnoreDefaultArgs = computed(() => store.getters.getExternalPlayerIgnoreDefaultArgs)

/** @type {import('vue').ComputedRef<string[]>} */
const externalPlayerCustomArgs = computed(() => JSON.parse(store.getters.getExternalPlayerCustomArgs))

const externalPlayerCustomArgsTooltip = computed(() => {
  const tooltip = t('Tooltips.External Player Settings.Custom External Player Arguments')

  const cmdArgs = store.getters.getExternalPlayerCmdArguments[externalPlayer.value]
  if (cmdArgs && typeof cmdArgs.defaultCustomArguments === 'string' && cmdArgs.defaultCustomArguments !== '') {
    const defaultArgs = t(
      'Tooltips.External Player Settings.DefaultCustomArgumentsTemplate',
      {
        defaultCustomArguments: cmdArgs.defaultCustomArguments
      })
    return `${tooltip} ${defaultArgs}`
  }

  return tooltip
})

/**
 * @param {string} value
 */
function updateExternalPlayer(value) {
  store.dispatch('updateExternalPlayer', value)
}

/**
 * @param {boolean} value
 */
function updateExternalPlayerIgnoreWarnings(value) {
  store.dispatch('updateExternalPlayerIgnoreWarnings', value)
}

/**
 * @param {boolean} value
 */
function updateExternalPlayerIgnoreDefaultArgs(value) {
  store.dispatch('updateExternalPlayerIgnoreDefaultArgs', value)
}

function chooseExternalPlayerExecutable() {
  window.ftElectron.chooseExecutable('externalPlayerExecutable')
}

/**
 * @param {string[]} args
 */
function handleExternalPlayerCustomArgs(args) {
  store.dispatch('updateExternalPlayerCustomArgs', JSON.stringify(args))
}

/** @type {import('vue').ComputedRef<boolean>} */
const showAddedExternalPlayerCustomArgs = computed(() => store.getters.getShowAddedExternalPlayerCustomArgs)

function handleAddedExternalPayerCustomArgs() {
  store.dispatch('updateShowAddedExternalPlayerCustomArgs', !showAddedExternalPlayerCustomArgs.value)
}
</script>
