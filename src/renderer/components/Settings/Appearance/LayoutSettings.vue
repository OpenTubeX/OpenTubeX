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
      <FtSettingsRow
        :title="t('Settings.Theme Settings.TV Layout')"
        :tooltip="t('Tooltips.Theme Settings.TV Layout')"
        :icon="['fas', 'tv']"
      >
        <FtToggleSwitch
          :label="t('Settings.Theme Settings.TV Layout')"
          hide-label
          :default-value="store.getters.getTvLayout"
          setting-key="tvLayout"
          @change="store.dispatch('updateTvLayout', $event)"
        />
      </FtSettingsRow>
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
          @change="updateUiScale"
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
          @change="updateUiRoundness"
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
          @change="updateAnimationSpeed"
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
      <FtSettingsRow
        :title="$t('Settings.Theme Settings.Hide Side Bar Labels')"
        :icon="['fas', 'font']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Theme Settings.Hide Side Bar Labels')"
          hide-label
          :default-value="hideLabelsSideBar"
          setting-key="hideLabelsSideBar"
          @change="updateHideLabelsSideBar"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="$t('Settings.Theme Settings.Hide Side Bar on Watch Pages')"
        :icon="['fas', 'eye-slash']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Theme Settings.Hide Side Bar on Watch Pages')"
          hide-label
          :default-value="hideSideBarOnWatchPages"
          setting-key="hideSideBarOnWatchPages"
          @change="updateHideSideBarOnWatchPages"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="$t('Settings.Theme Settings.Hide OpenTubeX Header Logo')"
        :icon="['fas', 'house']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Theme Settings.Hide OpenTubeX Header Logo')"
          hide-label
          :default-value="hideHeaderLogo"
          setting-key="hideHeaderLogo"
          @change="updateHideHeaderLogo"
        />
      </FtSettingsRow>
      <template v-if="usingElectron || IS_CAPACITOR">
        <FtSettingsRow
          :title="$t('Settings.Theme Settings.Move Downloads to App Header')"
          :icon="['fas', 'download']"
        >
          <FtToggleSwitch
            :label="$t('Settings.Theme Settings.Move Downloads to App Header')"
            hide-label
            :default-value="moveDownloadsToAppHeader"
            setting-key="moveDownloadsToAppHeader"
            @change="updateMoveDownloadsToAppHeader"
          />
        </FtSettingsRow>
        <FtSettingsRow
          :title="$t('Settings.Theme Settings.Move Settings to App Header')"
          :icon="['fas', 'gear']"
        >
          <FtToggleSwitch
            :label="$t('Settings.Theme Settings.Move Settings to App Header')"
            hide-label
            :default-value="moveSettingsToAppHeader"
            setting-key="moveSettingsToAppHeader"
            @change="updateMoveSettingsToAppHeader"
          />
        </FtSettingsRow>
      </template>
      <FtSettingsRow
        v-if="IS_CAPACITOR"
        :title="$t('Settings.Theme Settings.Always Show Mobile Search Bar')"
        :icon="['fas', 'magnifying-glass']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Theme Settings.Always Show Mobile Search Bar')"
          hide-label
          :default-value="alwaysShowMobileSearchBar"
          setting-key="alwaysShowMobileSearchBar"
          @change="store.dispatch('updateAlwaysShowMobileSearchBar', $event)"
        />
      </FtSettingsRow>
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
    v-if="usingElectron || IS_CAPACITOR"
    :title="t('Settings.Theme Settings.Sections.Tabs')"
    :icon="['fas', 'horizontal-tabs']"
  >
    <div class="settingsRows">
      <FtSettingsRow
        v-if="usingElectron"
        :title="t('Settings.Theme Settings.Tab Layout.Tab Layout')"
        :icon="['fas', 'vertical-tabs']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.Theme Settings.Tab Layout.Tab Layout')"
          :value="tabBarPosition"
          setting-key="tabBarPosition"
          :select-names="tabBarPositionNames"
          :select-values="TAB_BAR_POSITIONS"
          :option-icons="[['fas', 'panel-top'], ['fas', 'panel-bottom'], ['fas', 'panel-left'], ['fas', 'panel-right']]"
          @change="updateTabBarPosition"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="$t('Settings.Theme Settings.Show Tab Icons')"
        :description="tabsOffHint"
        :icon="['fas', 'images']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Theme Settings.Show Tab Icons')"
          hide-label
          :default-value="showTabIcons"
          setting-key="showTabIcons"
          :disabled="!store.getters.getTabsEnabled"
          @change="updateShowTabIcons"
        />
        <template
          v-if="usingElectron && showTabIcons"
          #details
        >
          <FtButton
            class="loadTabIconsButton"
            :label="loadingTabIcons
              ? $t('Settings.Theme Settings.Loading Missing Tab Icons')
              : $t('Settings.Theme Settings.Load Missing Tab Icons')"
            :icon="['fas', 'download']"
            :disabled="loadingTabIcons || !hasMissingTabIcons"
            @click="loadTabIcons"
          />
        </template>
      </FtSettingsRow>
      <FtSettingsRow
        :title="$t('Settings.Theme Settings.Show Tab Previews')"
        :description="tabsOffHint"
        :icon="['fas', 'eye']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Theme Settings.Show Tab Previews')"
          hide-label
          :default-value="showTabPreviews"
          setting-key="showTabPreviews"
          :disabled="!store.getters.getTabsEnabled"
          @change="updateShowTabPreviews"
        />
      </FtSettingsRow>
      <template v-if="usingElectron">
        <FtSettingsRow
          :title="$t('Settings.Theme Settings.Show New Tab Button Next to Tabs')"
          :icon="['fas', 'plus']"
        >
          <FtToggleSwitch
            :label="$t('Settings.Theme Settings.Show New Tab Button Next to Tabs')"
            hide-label
            :default-value="store.getters.getNewTabButtonNextToTabs"
            setting-key="newTabButtonNextToTabs"
            :disabled="!store.getters.getTabsEnabled"
            @change="store.dispatch('updateNewTabButtonNextToTabs', $event)"
          />
        </FtSettingsRow>
        <FtSettingsRow
          :title="$t('Settings.Theme Settings.Toggle Playback With Tab Icon')"
          :description="$t('Tooltips.Theme Settings.Toggle Playback With Tab Icon')"
          :icon="['fas', 'play']"
        >
          <FtToggleSwitch
            :label="$t('Settings.Theme Settings.Toggle Playback With Tab Icon')"
            hide-label
            :default-value="store.getters.getToggleTabPlaybackWithIcon"
            setting-key="toggleTabPlaybackWithIcon"
            :disabled="!store.getters.getTabsEnabled"
            @change="store.dispatch('updateToggleTabPlaybackWithIcon', $event)"
          />
        </FtSettingsRow>
        <FtSettingsRow
          :title="$t('Settings.Theme Settings.Switch Tabs on Mouse Release')"
          :description="$t('Tooltips.Theme Settings.Switch Tabs on Mouse Release')"
          :icon="['fas', 'arrow-pointer']"
        >
          <FtToggleSwitch
            :label="$t('Settings.Theme Settings.Switch Tabs on Mouse Release')"
            hide-label
            :default-value="store.getters.getSwitchTabsOnMouseRelease"
            setting-key="switchTabsOnMouseRelease"
            :disabled="!store.getters.getTabsEnabled"
            @change="store.dispatch('updateSwitchTabsOnMouseRelease', $event)"
          />
        </FtSettingsRow>
        <FtSettingsRow
          :title="t('Settings.Theme Settings.Tab Loading Indicator.Tab Loading Indicator')"
          :icon="['fas', 'circle-half-stroke']"
        >
          <FtSelect
            hide-label
            :placeholder="t('Settings.Theme Settings.Tab Loading Indicator.Tab Loading Indicator')"
            :value="store.getters.getTabLoadingIndicator"
            setting-key="tabLoadingIndicator"
            :select-names="[
              t('Settings.Theme Settings.Tab Loading Indicator.Bar'),
              t('Settings.Theme Settings.Tab Loading Indicator.Dot')
            ]"
            :select-values="['bar', 'dot']"
            :option-icons="[['fas', 'minus'], ['fas', 'circle']]"
            @change="store.dispatch('updateTabLoadingIndicator', $event)"
          />
        </FtSettingsRow>
      </template>
      <FtSettingsRow
        :title="$t('Settings.Theme Settings.Tab Width')"
        :description="tabsOffHint || $t('Tooltips.Theme Settings.Tab Width')"
        :icon="['fas', 'right-left']"
      >
        <FtSlider
          hide-label
          :label="$t('Settings.Theme Settings.Tab Width')"
          :default-value="fixedTabWidthSliderValue"
          setting-key="fixedTabWidth"
          :min-value="AUTO_TAB_WIDTH_SLIDER_VALUE"
          :max-value="MAX_FIXED_TAB_WIDTH"
          :step="FIXED_TAB_WIDTH_STEP"
          :min-value-label="$t('Global.Auto')"
          :disabled="!store.getters.getTabsEnabled"
          value-extension="px"
          @input="previewFixedTabWidth"
          @change="updateFixedTabWidth"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="usingElectron && isVerticalTabBarPosition(tabBarPosition)"
        :title="$t('Settings.Theme Settings.Vertical Tab Height')"
        :icon="['fas', 'grip-lines']"
      >
        <FtSlider
          hide-label
          :label="$t('Settings.Theme Settings.Vertical Tab Height')"
          :default-value="verticalTabHeight"
          setting-key="verticalTabHeight"
          :min-value="MIN_VERTICAL_TAB_HEIGHT"
          :max-value="MAX_VERTICAL_TAB_HEIGHT"
          :step="VERTICAL_TAB_HEIGHT_STEP"
          value-extension="px"
          @input="previewVerticalTabHeight"
          @change="updateVerticalTabHeight"
        />
      </FtSettingsRow>
    </div>
    <FtRelatedSettings topic="tabAppearance" />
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
          @change="updateScrollSpeed"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="$t('Settings.Theme Settings.Always Show Scrollbars')"
        :tooltip="$t('Tooltips.Theme Settings.Always Show Scrollbars')"
        :icon="['fas', 'eye']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Theme Settings.Always Show Scrollbars')"
          hide-label
          :default-value="alwaysShowScrollbars"
          setting-key="alwaysShowScrollbars"
          @change="updateAlwaysShowScrollbars"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="!IS_CAPACITOR"
        :title="t('Settings.Theme Settings.Click Scrollbar Track to Scroll')"
        :tooltip="t('Tooltips.Theme Settings.Click Scrollbar Track to Scroll')"
        :icon="['fas', 'grip-lines']"
      >
        <FtToggleSwitch
          :label="t('Settings.Theme Settings.Click Scrollbar Track to Scroll')"
          hide-label
          :default-value="scrollbarTrackClicks"
          setting-key="scrollbarTrackClicks"
          @change="store.dispatch('updateScrollbarTrackClicks', $event)"
        />
      </FtSettingsRow>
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
          @change="updateScrollbarThumbWidth"
        />
      </FtSettingsRow>
    </div>
  </FtSettingsSection>
  <FtSettingsSection
    :title="t('Settings.Theme Settings.Sections.Notifications')"
    :icon="['fas', 'bell']"
  >
    <div class="settingsRows">
      <FtSettingsRow
        :title="$t('Settings.Theme Settings.Toast Position.Toast Position')"
        :icon="['fas', 'message']"
      >
        <FtSelect
          hide-label
          :placeholder="$t('Settings.Theme Settings.Toast Position.Toast Position')"
          :value="toastPosition"
          setting-key="toastPosition"
          :select-names="toastPositionNames"
          :select-values="TOAST_POSITION_VALUES"
          :option-icons="getOptionIcons(TOAST_POSITION_VALUES, TOAST_POSITION_ICONS)"
          @change="updateToastPosition"
        />
        <template #details>
          <FtButton
            class="testToastButton"
            :label="t('Settings.Theme Settings.Toast Position.Test Toast')"
            :icon="['fas', 'message']"
            @click="showTestToast"
          />
        </template>
      </FtSettingsRow>
      <FtSettingsRow
        :title="$t('Settings.Theme Settings.Show Toast Timeout Indicator')"
        :icon="['fas', 'clock']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Theme Settings.Show Toast Timeout Indicator')"
          hide-label
          :default-value="showToastTimeoutIndicator"
          setting-key="showToastTimeoutIndicator"
          @change="updateShowToastTimeoutIndicator"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="$t('Settings.Theme Settings.Only Show Important Notifications')"
        :tooltip="$t('Tooltips.Theme Settings.Only Show Important Notifications')"
        :icon="['fas', 'bell-slash']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Theme Settings.Only Show Important Notifications')"
          hide-label
          :default-value="onlyShowImportantToasts"
          setting-key="onlyShowImportantToasts"
          @change="store.dispatch('updateOnlyShowImportantToasts', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="!IS_CAPACITOR && !onlyShowImportantToasts"
        :title="$t('Settings.Theme Settings.Show Progress as Notification')"
        :tooltip="$t('Tooltips.Theme Settings.Show Progress as Notification')"
        :icon="['fas', 'bars-progress']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Theme Settings.Show Progress as Notification')"
          hide-label
          :default-value="store.getters.getEffectiveShowProgressBarToast"
          setting-key="showProgressBarToast"
          @change="updateShowProgressBarToast"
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
    <FtRelatedSettings topic="appNotifications" />
  </FtSettingsSection>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtRelatedSettings from '../../FtRelatedSettings/FtRelatedSettings.vue'
import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import FtSlider from '../../FtSlider/FtSlider.vue'
import FtButton from '../../FtButton/FtButton.vue'
import FtPrompt from '../../FtPrompt/FtPrompt.vue'
import InterfaceCustomizer from './InterfaceCustomizer/InterfaceCustomizer.vue'

import store from '../../../store/index'
import {
  AUTO_TAB_WIDTH_SLIDER_VALUE,
  FIXED_TAB_WIDTH_STEP,
  MAX_FIXED_TAB_WIDTH,
  normalizeFixedTabWidth
} from '../../../constants/tabWidth'
import {
  MAX_VERTICAL_TAB_HEIGHT,
  MIN_VERTICAL_TAB_HEIGHT,
  VERTICAL_TAB_HEIGHT_STEP
} from '../../../constants/tabHeight'
import {
  isVerticalTabBarPosition,
  normalizeTabBarPosition,
  TAB_BAR_POSITIONS
} from '../../../constants/tabBarPosition'
import {
  MAX_SCROLLBAR_THUMB_WIDTH,
  MIN_SCROLLBAR_THUMB_WIDTH,
  normalizeScrollbarThumbWidth,
  SCROLLBAR_THUMB_WIDTH_STEP
} from '../../../constants/scrollbar'
import { normalizeToastPosition, TOAST_POSITION_ICONS, TOAST_POSITION_VALUES } from '../../../constants/toastPosition'
import { setAnimationSpeed } from '../../../helpers/animationSpeed'
import {
  MAX_SCROLL_SPEED,
  MIN_SCROLL_SPEED,
  normalizeScrollSpeed,
  SCROLL_SPEED_STEP
} from '../../../helpers/scrollSpeed'
import { getMissingTabAvatarTabs, loadMissingTabAvatars } from '../../../helpers/loadTabAvatars'
import { showToast } from '../../../helpers/utils'
import { getOptionIcons } from '../../../helpers/settingOptionIcons'
import { CAPACITOR_UI_SCALE_MIN, CAPACITOR_UI_SCALE_MAX } from '../../../helpers/capacitorUiScale'
import { UI_SCALE } from '../../../../constants.js'
import { MAX_FONT_SIZE, MIN_FONT_SIZE } from '../../../helpers/appFont'

const { t } = useI18n()

// Tabs can only be turned off in General in the mobile apps.
const tabsOffHint = computed(() => store.getters.getTabsEnabled
  ? ''
  : t('Settings.Turn On Elsewhere', {
      setting: t('Settings.General Settings.Enable Tabs'),
      location: t('Settings.General Settings.General Settings')
    }))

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

const toastPositionNames = computed(() => [
  t('Settings.Theme Settings.Toast Position.Bottom Left'),
  t('Settings.Theme Settings.Toast Position.Bottom Center'),
  t('Settings.Theme Settings.Toast Position.Bottom Right'),
  t('Settings.Theme Settings.Toast Position.Top Left'),
  t('Settings.Theme Settings.Toast Position.Top Center'),
  t('Settings.Theme Settings.Toast Position.Top Right')
])

/** @type {import('vue').ComputedRef<'bottom-left' | 'bottom-center' | 'bottom-right' | 'top-left' | 'top-center' | 'top-right'>} */
const toastPosition = computed(() => normalizeToastPosition(store.getters.getToastPosition))
let toastPositionUpdatePromise = Promise.resolve()

/**
 * @param {'bottom-left' | 'bottom-center' | 'bottom-right' | 'top-left' | 'top-center' | 'top-right'} value
 */
function updateToastPosition(value) {
  toastPositionUpdatePromise = store.dispatch('updateToastPosition', value)
}

async function showTestToast() {
  await toastPositionUpdatePromise
  showToast({
    message: t('Settings.Theme Settings.Toast Position.Test Toast'),
    icon: ['fas', 'message'],
    important: true
  })
}

const tabBarPositionNames = computed(() => [
  t('Settings.Theme Settings.Tab Layout.Horizontal Top'),
  t('Settings.Theme Settings.Tab Layout.Horizontal Bottom'),
  t('Settings.Theme Settings.Tab Layout.Vertical Left'),
  t('Settings.Theme Settings.Tab Layout.Vertical Right')
])

const tabBarPosition = computed(() => normalizeTabBarPosition(store.getters.getTabBarPosition))

/**
 * @param {'top' | 'bottom' | 'left' | 'right'} value
 */
function updateTabBarPosition(value) {
  store.dispatch('updateTabBarPosition', value)
}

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

/** @type {import('vue').ComputedRef<boolean>} */
const hideSideBarOnWatchPages = computed(() => store.getters.getHideSideBarOnWatchPages)

/**
 * @param {boolean} value
 */
function updateHideSideBarOnWatchPages(value) {
  store.dispatch('updateHideSideBarOnWatchPages', value)
}

const hideLabelsSideBar = computed(() => {
  return store.getters.getHideLabelsSideBar
})

/**
 * @param {boolean} value
 */
function updateHideLabelsSideBar(value) {
  store.dispatch('updateHideLabelsSideBar', value)
}

/** @type {import('vue').ComputedRef<boolean>} */
const alwaysShowScrollbars = computed(() => {
  return store.getters.getAlwaysShowScrollbars
})

/**
 * @param {boolean} value
 */
function updateAlwaysShowScrollbars(value) {
  store.dispatch('updateAlwaysShowScrollbars', value)
}

const scrollbarTrackClicks = computed(() => store.getters.getScrollbarTrackClicks)

/** @type {import('vue').ComputedRef<boolean>} */
const hideHeaderLogo = computed(() => {
  return store.getters.getHideHeaderLogo
})

const moveDownloadsToAppHeader = computed(() => store.getters.getMoveDownloadsToAppHeader)
const alwaysShowMobileSearchBar = computed(() => store.getters.getAlwaysShowMobileSearchBar)
const moveSettingsToAppHeader = computed(() => store.getters.getMoveSettingsToAppHeader)

function updateMoveDownloadsToAppHeader(value) {
  store.dispatch('updateMoveDownloadsToAppHeader', value)
}

function updateMoveSettingsToAppHeader(value) {
  store.dispatch('updateMoveSettingsToAppHeader', value)
}

/**
 * @param {boolean} value
 */
function updateHideHeaderLogo(value) {
  store.dispatch('updateHideHeaderLogo', value)
}

/** @type {import('vue').ComputedRef<boolean>} */
const showToastTimeoutIndicator = computed(() => store.getters.getShowToastTimeoutIndicator)

/**
 * @param {boolean} value
 */
function updateShowToastTimeoutIndicator(value) {
  store.dispatch('updateShowToastTimeoutIndicator', value)
}

/** @type {import('vue').ComputedRef<boolean>} */
const onlyShowImportantToasts = computed(() => store.getters.getOnlyShowImportantToasts)

/**
 * @param {boolean} value
 */
function updateShowProgressBarToast(value) {
  store.dispatch('updateShowProgressBarToast', value)
}

/** @type {import('vue').ComputedRef<boolean>} */
const showTabIcons = computed(() => store.getters.getShowTabIcons)
const hasMissingTabIcons = computed(() => getMissingTabAvatarTabs(store.getters.getTabs).length > 0)
const loadingTabIcons = ref(false)

async function loadTabIcons() {
  if (loadingTabIcons.value) return
  loadingTabIcons.value = true
  try {
    const { loaded, failed } = await loadMissingTabAvatars(store.getters.getTabs)
    if (loaded === 0 && failed === 0) {
      showToast({
        message: t('Settings.Theme Settings.No Missing Tab Icons'),
        icon: ['fas', 'circle-info'],
      })
    } else if (failed > 0) {
      showToast({
        message: t('Settings.Theme Settings.Loaded Tab Icons With Failures', { loaded, failed }),
        icon: ['fas', 'circle-exclamation'],
      })
    } else {
      showToast({
        message: t('Settings.Theme Settings.Loaded Tab Icons', { count: loaded }, loaded),
        icon: ['fas', 'check'],
      })
    }
  } finally {
    loadingTabIcons.value = false
  }
}

/**
 * @param {boolean} value
 */
function updateShowTabIcons(value) {
  store.dispatch('updateShowTabIcons', value)
}

/** @type {import('vue').ComputedRef<boolean>} */
const showTabPreviews = computed(() => store.getters.getShowTabPreviews)

/**
 * @param {boolean} value
 */
function updateShowTabPreviews(value) {
  store.dispatch('updateShowTabPreviews', value)
}

/** @type {import('vue').ComputedRef<number>} */
const fixedTabWidthSliderValue = computed(() =>
  normalizeFixedTabWidth(store.getters.getFixedTabWidth) || AUTO_TAB_WIDTH_SLIDER_VALUE)

/**
 * The saved tab width for a slider position, 0 for Auto.
 * @param {number} value
 */
function tabWidthFromSlider(value) {
  return value === AUTO_TAB_WIDTH_SLIDER_VALUE ? 0 : value
}

/**
 * @param {number} value
 */
function previewFixedTabWidth(value) {
  store.commit('setFixedTabWidth', tabWidthFromSlider(value))
}

/**
 * @param {number} value
 */
function updateFixedTabWidth(value) {
  store.dispatch('updateFixedTabWidth', tabWidthFromSlider(value))
}

/** @type {import('vue').ComputedRef<number>} */
const verticalTabHeight = computed(() => store.getters.getVerticalTabHeight)

/**
 * @param {number} value
 */
function previewVerticalTabHeight(value) {
  store.commit('setVerticalTabHeight', value)
}

/**
 * @param {number} value
 */
function updateVerticalTabHeight(value) {
  store.dispatch('updateVerticalTabHeight', value)
}

/** @type {import('vue').ComputedRef<number>} */
const uiScale = computed(() => store.getters.getUiScale)

/** @type {import('vue').ComputedRef<number>} */
const fontSize = computed(() => store.getters.getFontSize)

/**
 * @param {number} value
 */
function updateUiScale(value) {
  store.dispatch('updateUiScale', value)
}

const uiRoundness = computed(() => store.getters.getUiRoundness)
const scrollbarThumbWidth = computed(
  () => normalizeScrollbarThumbWidth(store.getters.getScrollbarThumbWidth)
)
const scrollSpeed = computed(() => normalizeScrollSpeed(store.getters.getScrollSpeed))
const visibleSearchSuggestions = computed(() => store.getters.getVisibleSearchSuggestions)
const animationSpeed = computed(() => store.getters.getAnimationSpeed)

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
function updateUiRoundness(value) {
  store.dispatch('updateUiRoundness', value)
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
function updateScrollbarThumbWidth(value) {
  store.dispatch('updateScrollbarThumbWidth', value)
}

/**
 * @param {number} value
 */
function updateScrollSpeed(value) {
  store.dispatch('updateScrollSpeed', value)
}

/**
 * @param {number} value
 */
function previewAnimationSpeed(value) {
  setAnimationSpeed(value)
}

/**
 * @param {number} value
 */
function updateAnimationSpeed(value) {
  store.dispatch('updateAnimationSpeed', value)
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

<style scoped>
/* Buttons that act on a row's setting sit below its text. */
.testToastButton,
.loadTabIconsButton {
  margin-block-start: 8px;
  margin-inline-start: 0;
}
</style>
