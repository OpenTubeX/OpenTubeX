<template>
  <FtSettingsSection
    :title="t('Settings.Theme Settings.Sections.Interface')"
    :icon="['fas', 'display']"
  >
    <div class="settingsRows">
      <FtSettingsRow
        v-if="IS_CAPACITOR"
        :title="t('Settings.General Settings.Mobile Layout.Mobile Layout')"
        :icon="['fas', 'smartphone']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.General Settings.Mobile Layout.Mobile Layout')"
          :value="capacitorLayoutMode"
          setting-key="capacitorLayoutMode"
          :select-names="capacitorLayoutModeNames"
          :select-values="CAPACITOR_LAYOUT_MODE_VALUES"
          :option-icons="[['fas', 'devices'], ['fas', 'smartphone'], ['fas', 'tablet']]"
          @change="store.dispatch('updateCapacitorLayoutMode', $event)"
        />
      </FtSettingsRow>
      <FtSettingSwitchRow
        setting="tvLayout"
        :title="t('Settings.Theme Settings.TV Layout')"
        :tooltip="t('Tooltips.Theme Settings.TV Layout')"
        :icon="['fas', 'tv']"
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
      <FtSettingsRow
        :title="t('Settings.Theme Settings.Font Size')"
        :icon="['fas', 'font']"
      >
        <FtSlider
          hide-label
          :label="t('Settings.Theme Settings.Font Size')"
          :default-value="fontSize"
          setting-key="fontSize"
          :min-value="MIN_FONT_SIZE"
          :max-value="MAX_FONT_SIZE"
          :step="5"
          value-extension="%"
          @change="store.dispatch('updateFontSize', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.Theme Settings.UI Density.UI Density')"
        :description="t('Tooltips.Theme Settings.UI Density')"
        :icon="['fas', 'density']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.Theme Settings.UI Density.UI Density')"
          :value="uiDensity"
          setting-key="uiDensity"
          :select-names="uiDensityNames"
          :select-values="UI_DENSITY_VALUES"
          @change="store.dispatch('updateUiDensity', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.Theme Settings.UI Roundness')"
        :icon="['fas', 'circle']"
      >
        <FtSlider
          hide-label
          :label="t('Settings.Theme Settings.UI Roundness')"
          :default-value="uiRoundness"
          setting-key="uiRoundness"
          :min-value="0"
          :max-value="200"
          :step="5"
          value-extension="%"
          @input="previewUiRoundness"
          @change="uiRoundness = $event"
        />
      </FtSettingsRow>
      <!-- Mobile apps never blur behind dialogs and sheets (see App.vue). -->
      <FtSettingsRow
        v-if="!IS_CAPACITOR"
        :title="t('Settings.Theme Settings.Modal Backdrop.Modal Backdrop')"
        :description="t('Tooltips.Theme Settings.Modal Backdrop')"
        :icon="['fas', 'opacity']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.Theme Settings.Modal Backdrop.Modal Backdrop')"
          :value="modalBackdrop"
          setting-key="modalBackdrop"
          :select-names="modalBackdropNames"
          :select-values="MODAL_BACKDROP_VALUES"
          :option-icons="[['fas', 'blur'], ['fas', 'circle-half-stroke']]"
          @change="store.dispatch('updateModalBackdrop', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.General Settings.Link Underlines.Link Underlines')"
        :icon="['fas', 'underline']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.General Settings.Link Underlines.Link Underlines')"
          :value="linkUnderline"
          setting-key="linkUnderline"
          :select-names="linkUnderlineNames"
          :select-values="LINK_UNDERLINE_VALUES"
          :option-icons="[['fas', 'arrow-pointer'], ['fas', 'font'], ['fas', 'underline']]"
          @change="store.dispatch('updateLinkUnderline', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.General Settings.Reduced Motion.Reduced Motion')"
        :icon="['fas', 'pause']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.General Settings.Reduced Motion.Reduced Motion')"
          :value="store.getters.getReducedMotion"
          setting-key="reducedMotion"
          :select-names="reducedMotionNames"
          :select-values="REDUCED_MOTION_VALUES"
          @change="store.dispatch('updateReducedMotion', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.Theme Settings.Animation Speed')"
        :icon="['fas', 'gauge']"
      >
        <FtSlider
          hide-label
          :label="t('Settings.Theme Settings.Animation Speed')"
          :default-value="animationSpeed"
          setting-key="animationSpeed"
          :min-value="25"
          :max-value="200"
          :step="5"
          :disabled="reducedMotionEnabled"
          value-extension="%"
          @input="previewAnimationSpeed"
          @change="animationSpeed = $event"
        />
      </FtSettingsRow>
    </div>
    <InterfaceCustomizer />
  </FtSettingsSection>
  <FtSettingsSection
    :title="t('Settings.Theme Settings.Sections.Side Bar and Header')"
    :icon="['fas', 'bars']"
  >
    <div class="settingsRows">
      <FtSettingsRow
        :title="$t('Settings.Theme Settings.Expand Side Bar by Default')"
        :icon="['fas', 'bars']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Theme Settings.Expand Side Bar by Default')"
          hide-label
          :default-value="expandSideBar"
          setting-key="expandSideBar"
          @change="handleExpandSideBar"
        />
      </FtSettingsRow>
      <FtSettingSwitchRow
        setting="hideLabelsSideBar"
        :title="$t('Settings.Theme Settings.Hide Side Bar Labels')"
        :icon="['fas', 'font']"
      />
      <FtSettingSwitchRow
        setting="hideSideBarOnWatchPages"
        :title="$t('Settings.Theme Settings.Hide Side Bar on Watch Pages')"
        :icon="['fas', 'eye-slash']"
      />
      <FtSettingSwitchRow
        setting="hideHeaderLogo"
        :title="$t('Settings.Theme Settings.Hide OpenTubeX Header Logo')"
        :icon="['fas', 'house']"
      />
      <template v-if="usingElectron || IS_CAPACITOR">
        <FtSettingSwitchRow
          setting="moveDownloadsToAppHeader"
          :title="$t('Settings.Theme Settings.Move Downloads to App Header')"
          :icon="['fas', 'download']"
        />
        <FtSettingSwitchRow
          setting="moveSettingsToAppHeader"
          :title="$t('Settings.Theme Settings.Move Settings to App Header')"
          :icon="['fas', 'gear']"
        />
      </template>
      <FtSettingSwitchRow
        v-if="IS_CAPACITOR"
        setting="alwaysShowMobileSearchBar"
        :title="$t('Settings.Theme Settings.Always Show Mobile Search Bar')"
        :icon="['fas', 'magnifying-glass']"
      />
      <FtSettingsRow
        :title="t('Settings.Theme Settings.Visible Search Suggestions')"
        :tooltip="t('Tooltips.Theme Settings.Visible Search Suggestions')"
        :icon="['fas', 'search-suggestions']"
      >
        <FtSlider
          hide-label
          :label="t('Settings.Theme Settings.Visible Search Suggestions')"
          :default-value="visibleSearchSuggestions"
          setting-key="visibleSearchSuggestions"
          :min-value="5"
          :max-value="50"
          :step="1"
          @change="store.dispatch('updateVisibleSearchSuggestions', $event)"
        />
      </FtSettingsRow>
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
      <FtSettingsRow
        :title="t('Settings.Theme Settings.Scroll Speed')"
        :description="t('Tooltips.Theme Settings.Scroll Speed')"
        :icon="['fas', 'gauge']"
      >
        <FtSlider
          hide-label
          :label="t('Settings.Theme Settings.Scroll Speed')"
          :default-value="scrollSpeed"
          setting-key="scrollSpeed"
          :min-value="MIN_SCROLL_SPEED"
          :max-value="MAX_SCROLL_SPEED"
          :step="SCROLL_SPEED_STEP"
          value-extension="%"
          @change="store.dispatch('updateScrollSpeed', $event)"
        />
      </FtSettingsRow>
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
      <FtSettingsRow
        :title="t('Settings.Theme Settings.Scrollbar Width')"
        :icon="['fas', 'right-left']"
      >
        <FtSlider
          hide-label
          :label="t('Settings.Theme Settings.Scrollbar Width')"
          :default-value="scrollbarThumbWidth"
          setting-key="scrollbarThumbWidth"
          :min-value="MIN_SCROLLBAR_THUMB_WIDTH"
          :max-value="MAX_SCROLLBAR_THUMB_WIDTH"
          :step="SCROLLBAR_THUMB_WIDTH_STEP"
          value-extension="px"
          @input="previewScrollbarThumbWidth"
          @change="store.dispatch('updateScrollbarThumbWidth', $event)"
        />
      </FtSettingsRow>
    </div>
    <FtPrompt
      v-if="restartPromptSetting !== null"
      autosize
      :label="$t('Settings.Restart Required')"
      :extra-labels="[$t('Settings[\'The app needs to restart for changes to take effect. Restart and apply change?\']')]"
      :option-names="restartPromptNames"
      :option-values="RESTART_PROMPT_VALUES"
      :option-icons="[['fas', 'arrows-rotate'], ['fas', 'xmark']]"
      @click="handleRestartPrompt"
    />
  </FtSettingsSection>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingSwitchRow from '../../FtSettingSwitchRow/FtSettingSwitchRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import FtSlider from '../../FtSlider/FtSlider.vue'
import FtPrompt from '../../FtPrompt/FtPrompt.vue'
import InterfaceCustomizer from './InterfaceCustomizer/InterfaceCustomizer.vue'

import store from '../../../store/index'
import { useSetting } from '../../../composables/useSetting'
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
import { MAX_FONT_SIZE, MIN_FONT_SIZE } from '../../../helpers/appFont'

const { t } = useI18n()

const IS_CAPACITOR = !!process.env.IS_CAPACITOR
/** @type {boolean} */
const usingElectron = process.env.IS_ELECTRON
const CAPACITOR_LAYOUT_MODE_VALUES = ['auto', 'phone', 'tablet']
const capacitorLayoutMode = computed(() => store.getters.getCapacitorLayoutMode)
const capacitorLayoutModeNames = computed(() => [
  t('Settings.General Settings.Mobile Layout.Automatic'),
  t('Settings.General Settings.Mobile Layout.Phone'),
  t('Settings.General Settings.Mobile Layout.Tablet')
])

const MODAL_BACKDROP_VALUES = ['blur', 'dim']
const REDUCED_MOTION_VALUES = ['system', 'on', 'off']

const reducedMotionNames = computed(() => [
  t('Settings.General Settings.Reduced Motion.System'),
  t('Settings.General Settings.Reduced Motion.Force On'),
  t('Settings.General Settings.Reduced Motion.Force Off')
])

const modalBackdropNames = computed(() => [
  t('Settings.Theme Settings.Modal Backdrop.Dim and Blur'),
  t('Settings.Theme Settings.Modal Backdrop.Dim Only')
])
/** @type {import('vue').ComputedRef<'blur' | 'dim'>} */
const modalBackdrop = computed(() => store.getters.getModalBackdrop)

const UI_DENSITY_VALUES = ['compact', 'default', 'comfortable']
const uiDensityNames = computed(() => [
  t('Settings.Theme Settings.UI Density.Compact'),
  t('Settings.Theme Settings.UI Density.Default'),
  t('Settings.Theme Settings.UI Density.Comfortable')
])
/** @type {import('vue').ComputedRef<'compact' | 'default' | 'comfortable'>} */
const uiDensity = computed(() => store.getters.getUiDensity)

const LINK_UNDERLINE_VALUES = ['hover', 'never', 'always']

const linkUnderlineNames = computed(() => [
  t('Settings.General Settings.Link Underlines.On Hover'),
  t('Settings.General Settings.Link Underlines.Never'),
  t('Settings.General Settings.Link Underlines.Always')
])

/** @type {import('vue').ComputedRef<'hover' | 'never' | 'always'>} */
const linkUnderline = computed(() => store.getters.getLinkUnderline)

/** @type {import('vue').ComputedRef<boolean>} */
const expandSideBar = computed(() => {
  return store.getters.getExpandSideBar
})

/** @type {import('vue').ComputedRef<boolean>} */
const isSideNavOpen = computed(() => {
  return store.getters.getIsSideNavOpen
})

/**
 * @param {boolean} value
 */
function handleExpandSideBar(value) {
  if (isSideNavOpen.value !== value) {
    store.commit('toggleSideNav')
  }

  store.dispatch('updateExpandSideBar', value)
}

const uiScale = useSetting('uiScale')

/** @type {import('vue').ComputedRef<number>} */
const fontSize = computed(() => store.getters.getFontSize)

const uiRoundness = useSetting('uiRoundness')
const scrollbarThumbWidth = computed(
  () => normalizeScrollbarThumbWidth(store.getters.getScrollbarThumbWidth)
)
const scrollSpeed = computed(() => normalizeScrollSpeed(store.getters.getScrollSpeed))
const visibleSearchSuggestions = computed(() => store.getters.getVisibleSearchSuggestions)
const animationSpeed = useSetting('animationSpeed')

const systemReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const systemReducedMotionEnabled = ref(systemReducedMotion.matches)
const reducedMotion = computed(() => store.getters.getReducedMotion)
const reducedMotionEnabled = computed(() => reducedMotion.value === 'on' ||
  (reducedMotion.value === 'system' && systemReducedMotionEnabled.value))

function updateSystemReducedMotion(event) {
  systemReducedMotionEnabled.value = event.matches
}

onMounted(() => {
  systemReducedMotion.addEventListener('change', updateSystemReducedMotion)
})
onUnmounted(() => {
  systemReducedMotion.removeEventListener('change', updateSystemReducedMotion)
})

/**
 * @param {number} value
 */
function previewUiRoundness(value) {
  store.commit('setUiRoundness', value)
}

/**
 * @param {number} value
 */
function previewScrollbarThumbWidth(value) {
  store.commit('setScrollbarThumbWidth', value)
}

/**
 * @param {number} value
 */
function previewAnimationSpeed(value) {
  setAnimationSpeed(value)
}

const RESTART_PROMPT_VALUES = [
  'restart',
  'cancel'
]

const restartPromptNames = computed(() => [
  t('Yes, Restart'),
  t('Cancel')
])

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
  if (value === null || value === 'cancel' || (process.env.IS_ELECTRON && !await window.ftElectron.confirmRestart())) {
    restartSettingValues[setting] = !restartSettingValues[setting]
    return
  }

  if (process.env.IS_ELECTRON) {
    const action = `update${setting[0].toUpperCase()}${setting.slice(1)}`
    store.dispatch(action, restartSettingValues[setting]).then(() => {
      window.ftElectron.relaunch()
    })
  }
}
</script>
