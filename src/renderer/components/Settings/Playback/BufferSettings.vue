<template>
  <FtSettingsSection
    :title="t('Settings.Player Settings.Buffering.Buffering')"
    :icon="['fas', 'bars-progress']"
  >
    <p class="bufferDescription">
      {{ t('Settings.Player Settings.Buffering.Description') }}
    </p>
    <div class="settingsRows">
      <FtSettingPresetRow
        :title="t('Settings.Player Settings.Buffering.Preset')"
        :icon="['fas', 'sliders']"
        :presets="BUFFER_PRESETS"
        :names="presetNames"
        default-preset="default"
        :show-sync="false"
      />
      <FtSettingsRow
        v-for="slider in sliders"
        :key="slider.key"
        :title="slider.label"
        :description="slider.hint"
        :tooltip="slider.tooltip"
        :icon="slider.icon"
        :performance-impact-key="slider.key"
      >
        <FtSlider
          hide-label
          :label="slider.label"
          :default-value="settings[slider.key]"
          :setting-key="slider.key"
          :min-value="BUFFER_SETTING_RANGES[slider.key].min"
          :max-value="BUFFER_SETTING_RANGES[slider.key].max"
          :step="BUFFER_SETTING_RANGES[slider.key].step"
          value-extension="s"
          @change="store.dispatch(slider.action, $event)"
        />
      </FtSettingsRow>
    </div>
  </FtSettingsSection>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingPresetRow from '../../FtSettingPresetRow/FtSettingPresetRow.vue'
import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSlider from '../../FtSlider/FtSlider.vue'

import store from '../../../store/index'
import { BUFFER_PRESETS, BUFFER_SETTING_RANGES } from '../../../helpers/player/buffering'

const { t } = useI18n()

/** @type {import('vue').ComputedRef<import('../../../helpers/player/buffering').BufferSettings>} */
const settings = computed(() => ({
  bufferAhead: store.getters.getBufferAhead,
  bufferBehind: store.getters.getBufferBehind,
  bufferBeforePlaying: store.getters.getBufferBeforePlaying,
}))

const presetNames = computed(() => ({
  dataSaver: t('Settings.Player Settings.Buffering.Presets.Data Saver'),
  default: t('Settings.Player Settings.Buffering.Presets.Default'),
  smooth: t('Settings.Player Settings.Buffering.Presets.Smooth Playback'),
  custom: t('Settings.Player Settings.Buffering.Presets.Custom'),
}))

const sliders = computed(() => [{
  key: 'bufferAhead',
  label: t('Settings.Player Settings.Buffering.Buffer Ahead'),
  hint: t('Settings.Player Settings.Buffering.Buffer Ahead Hint'),
  icon: ['fas', 'forward'],
  tooltip: t('Settings.Player Settings.Buffering.Buffer Ahead Tooltip', { value: defaultValueLabel('bufferAhead') }),
  action: 'updateBufferAhead',
}, {
  key: 'bufferBehind',
  label: t('Settings.Player Settings.Buffering.Rewind Buffer'),
  hint: t('Settings.Player Settings.Buffering.Rewind Buffer Hint'),
  icon: ['fas', 'backward-step'],
  tooltip: t('Settings.Player Settings.Buffering.Rewind Buffer Tooltip', { value: defaultValueLabel('bufferBehind') }),
  action: 'updateBufferBehind',
}, {
  key: 'bufferBeforePlaying',
  label: t('Settings.Player Settings.Buffering.Buffer Before Playing'),
  hint: t('Settings.Player Settings.Buffering.Buffer Before Playing Hint'),
  icon: ['fas', 'play'],
  tooltip: t('Settings.Player Settings.Buffering.Buffer Before Playing Tooltip', { value: defaultValueLabel('bufferBeforePlaying') }),
  action: 'updateBufferBeforePlaying',
}])

/**
 * @param {keyof import('../../../helpers/player/buffering').BufferSettings} key
 */
function defaultValueLabel(key) {
  return `${BUFFER_PRESETS.default[key]}s`
}
</script>

<style scoped src="./BufferSettings.css" />
