<template>
  <FtSettingsSection
    :title="t('Settings.Theme Settings.Sections.Interface')"
    :icon="['fas', 'display']"
  >
    <div class="settingsRows">
      <FtSettingSelectRow
        v-if="IS_CAPACITOR"
        setting="capacitorLayoutMode"
        :title="t('Settings.General Settings.Mobile Layout.Mobile Layout')"
        :icon="['fas', 'smartphone']"
        :select-names="capacitorLayoutModeNames"
        :select-values="CAPACITOR_LAYOUT_MODE_VALUES"
        :option-icons="[['fas', 'devices'], ['fas', 'smartphone'], ['fas', 'tablet']]"
      />
      <FtSettingSwitchRow
        setting="tvLayout"
        :title="t('Settings.Theme Settings.TV Layout')"
        :tooltip="t('Tooltips.Theme Settings.TV Layout')"
        :icon="['fas', 'tv']"
      />
      <FtSettingSwitchRow
        v-if="IS_ANDROID && television"
        setting="tvScreenMargin"
        :title="t('Settings.Theme Settings.TV Screen Margin')"
        :description="t('Tooltips.Theme Settings.TV Screen Margin')"
        :icon="['fas', 'fullscreen']"
      />
      <InterfaceCustomizer
        v-if="watchPageLayoutEditor.available.value"
        subpage="customize-watch-page"
        :title="t('Settings.Watch Page Layout.Customize')"
        :icon="['fas', 'table-columns']"
        :tab-ids="['watchPage']"
        setting-key="watchPageLayout"
      />
      <FtSettingsRow
        v-if="usingElectron"
        :title="$t('Settings.Theme Settings.Use Custom Title Bar')"
        :tooltip="$t('Tooltips.Theme Settings.Use Custom Title Bar')"
        :icon="['fas', 'horizontal-tabs']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Theme Settings.Use Custom Title Bar')"
          hide-label
          :default-value="restartSettingValues.customTitleBar"
          setting-key="customTitleBar"
          @change="requestRestart('customTitleBar', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="usingElectron || IS_CAPACITOR"
        :title="$t('Settings.Theme Settings.UI Scale')"
        :icon="['fas', 'magnifying-glass']"
      >
        <FtSlider
          hide-label
          :label="$t('Settings.Theme Settings.UI Scale')"
          :default-value="uiScale"
          :min-value="IS_CAPACITOR ? CAPACITOR_UI_SCALE_MIN : UI_SCALE.MIN"
          :max-value="IS_CAPACITOR ? CAPACITOR_UI_SCALE_MAX : UI_SCALE.MAX"
          :step="UI_SCALE.STEP"
          value-extension="%"
          @change="uiScale = $event"
        />
      </FtSettingsRow>
      <FtSettingSelectRow
        setting="uiDensity"
        :title="t('Settings.Theme Settings.UI Density.UI Density')"
        :description="t('Tooltips.Theme Settings.UI Density')"
        :icon="['fas', 'density']"
      />
      <FtSettingSliderRow
        setting="uiRoundness"
        :title="t('Settings.Theme Settings.UI Roundness')"
        :icon="['fas', 'circle']"
        :min-value="0"
        :max-value="200"
        :step="5"
        value-extension="%"
        @input="store.dispatch('previewSetting', { settingId: 'uiRoundness', value: $event })"
      />
      <!-- Mobile apps never blur behind dialogs and sheets (see App.vue). -->
      <FtSettingSelectRow
        v-if="!IS_CAPACITOR"
        setting="modalBackdrop"
        :title="t('Settings.Theme Settings.Modal Backdrop.Modal Backdrop')"
        :description="t('Tooltips.Theme Settings.Modal Backdrop')"
        :icon="['fas', 'opacity']"
        :option-icons="[['fas', 'blur'], ['fas', 'circle-half-stroke']]"
      />
      <FtSettingSelectRow
        setting="linkUnderline"
        :title="t('Settings.General Settings.Link Underlines.Link Underlines')"
        :icon="['fas', 'underline']"
        :option-icons="[['fas', 'arrow-pointer'], ['fas', 'font'], ['fas', 'underline']]"
      />
      <FtSettingSelectRow
        setting="reducedMotion"
        :title="t('Settings.General Settings.Reduced Motion.Reduced Motion')"
        :icon="['fas', 'pause']"
      />
      <FtSettingSliderRow
        setting="animationSpeed"
        :title="t('Settings.Theme Settings.Animation Speed')"
        :icon="['fas', 'gauge']"
        :min-value="25"
        :max-value="200"
        :step="5"
        :disabled="reducedMotionEnabled"
        value-extension="%"
        @input="setAnimationSpeed"
      />
    </div>
  </FtSettingsSection>
  <FtSettingsSection
    :title="t('Settings.Theme Settings.Sections.Scrolling')"
    :icon="['fas', 'arrow-down']"
  >
    <div class="settingsRows">
      <FtSettingsRow
        v-if="usingElectron"
        :title="$t('Settings.Theme Settings.Disable Smooth Scrolling')"
        :icon="['fas', 'arrow-down']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Theme Settings.Disable Smooth Scrolling')"
          hide-label
          :default-value="restartSettingValues.disableSmoothScrolling"
          @change="requestRestart('disableSmoothScrolling', $event)"
        />
      </FtSettingsRow>
      <FtSettingSliderRow
        setting="scrollSpeed"
        :title="t('Settings.Theme Settings.Scroll Speed')"
        :description="t('Tooltips.Theme Settings.Scroll Speed')"
        :icon="['fas', 'gauge']"
        :value="scrollSpeed"
        :min-value="MIN_SCROLL_SPEED"
        :max-value="MAX_SCROLL_SPEED"
        :step="SCROLL_SPEED_STEP"
        value-extension="%"
      />
      <FtSettingSwitchRow
        setting="alwaysShowScrollbars"
        :title="$t('Settings.Theme Settings.Always Show Scrollbars')"
        :tooltip="$t('Tooltips.Theme Settings.Always Show Scrollbars')"
        :icon="['fas', 'eye']"
      />
      <FtSettingSwitchRow
        v-if="!IS_CAPACITOR"
        setting="scrollbarTrackClicks"
        :title="t('Settings.Theme Settings.Click Scrollbar Track to Scroll')"
        :tooltip="t('Tooltips.Theme Settings.Click Scrollbar Track to Scroll')"
        :icon="['fas', 'grip-lines']"
      />
      <FtSettingSliderRow
        setting="scrollbarThumbWidth"
        :title="t('Settings.Theme Settings.Scrollbar Width')"
        :icon="['fas', 'right-left']"
        :value="scrollbarThumbWidth"
        :min-value="MIN_SCROLLBAR_THUMB_WIDTH"
        :max-value="MAX_SCROLLBAR_THUMB_WIDTH"
        :step="SCROLLBAR_THUMB_WIDTH_STEP"
        value-extension="px"
        @input="store.dispatch('previewSetting', { settingId: 'scrollbarThumbWidth', value: $event })"
      />
    </div>
    <FtPrompt
      v-if="restartPromptSetting !== null"
      autosize
      :label="$t('Settings.Restart Required')"
      :extra-labels="[$t('Settings[\'The app needs to restart for changes to take effect. Restart and apply change?\']')]"
      :option-names="[t('Yes, Restart'), t('Cancel')]"
      :option-values="['restart', 'cancel']"
      :option-icons="[['fas', 'arrows-rotate'], ['fas', 'xmark']]"
      @click="handleRestartPrompt"
    />
  </FtSettingsSection>
</template>

<script setup>
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingSelectRow from '../../FtSettingSelectRow/FtSettingSelectRow.vue'
import FtSettingSliderRow from '../../FtSettingSliderRow/FtSettingSliderRow.vue'
import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingSwitchRow from '../../FtSettingSwitchRow/FtSettingSwitchRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import FtSlider from '../../FtSlider/FtSlider.vue'
import FtPrompt from '../../FtPrompt/FtPrompt.vue'
import InterfaceCustomizer from './InterfaceCustomizer/InterfaceCustomizer.vue'

import store from '../../../store/index'
import { defaultUpdaterId } from '../../../store/modules/settings'
import { usePhoneLayout } from '../../../composables/usePhoneLayout'
import { useSetting } from '../../../composables/useSetting'
import { useWatchPageLayoutEditor } from '../../../composables/useWatchPageLayout'
import {
  MAX_SCROLLBAR_THUMB_WIDTH,
  MIN_SCROLLBAR_THUMB_WIDTH,
  normalizeScrollbarThumbWidth,
  SCROLLBAR_THUMB_WIDTH_STEP
} from '../../../constants/scrollbar'
import { setAnimationSpeed } from '../../../helpers/animationSpeed'
import {
  MAX_SCROLL_SPEED,
  MIN_SCROLL_SPEED,
  normalizeScrollSpeed,
  SCROLL_SPEED_STEP
} from '../../../helpers/scrollSpeed'
import { CAPACITOR_UI_SCALE_MIN, CAPACITOR_UI_SCALE_MAX } from '../../../helpers/capacitorUiScale'
import { UI_SCALE } from '../../../../constants.js'

const { t } = useI18n()

const IS_CAPACITOR = !!process.env.IS_CAPACITOR
const IS_ANDROID = !!process.env.IS_ANDROID
/** @type {boolean} */
const usingElectron = process.env.IS_ELECTRON
const CAPACITOR_LAYOUT_MODE_VALUES = ['auto', 'phone', 'tablet']
// The TV margin is part of the Android app only (androidTelevision.css).
const television = computed(() => store.getters.getTelevision)
const capacitorLayoutModeNames = computed(() => [
  t('Settings.General Settings.Mobile Layout.Automatic'),
  t('Settings.General Settings.Mobile Layout.Phone'),
  t('Settings.General Settings.Mobile Layout.Tablet')
])

const watchPageLayoutEditor = useWatchPageLayoutEditor()

const uiScale = useSetting('uiScale')

const scrollbarThumbWidth = computed(
  () => normalizeScrollbarThumbWidth(store.getters.getScrollbarThumbWidth)
)
const scrollSpeed = computed(() => normalizeScrollSpeed(store.getters.getScrollSpeed))

const systemReducedMotion = usePhoneLayout('(prefers-reduced-motion: reduce)')
const reducedMotion = computed(() => store.getters.getReducedMotion)
const reducedMotionEnabled = computed(() => reducedMotion.value === 'on' ||
  (reducedMotion.value === 'system' && systemReducedMotion.value))

/** Settings that only take effect after the app restarts. */
const restartSettingValues = reactive({
  disableSmoothScrolling: store.getters.getDisableSmoothScrolling,
  customTitleBar: store.getters.getCustomTitleBar
})
/** @type {import('vue').Ref<'disableSmoothScrolling' | 'customTitleBar' | null>} */
const restartPromptSetting = ref(null)

/**
 * @param {'disableSmoothScrolling' | 'customTitleBar'} setting
 * @param {boolean} value
 */
function requestRestart(setting, value) {
  restartSettingValues[setting] = value
  restartPromptSetting.value = setting
}

/**
 * @param {'restart' | 'cancel' | null} value
 */
async function handleRestartPrompt(value) {
  const setting = restartPromptSetting.value
  restartPromptSetting.value = null

  // Asked before saving, so cancelling the running downloads prompt keeps the setting
  if (value !== 'restart' || !await window.ftElectron.confirmRestart()) {
    restartSettingValues[setting] = !restartSettingValues[setting]
    return
  }

  await store.dispatch(defaultUpdaterId(setting), restartSettingValues[setting])
  window.ftElectron.relaunch()
}
</script>
