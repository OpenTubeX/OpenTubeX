<template>
  <FtSettingsSection
    :title="t('Settings.Categories.Behavior')"
    :icon="['fas', 'sliders']"
  >
    <div class="settingsRows">
      <FtSettingSwitchRow
        setting="enableMobileTabs"
        :description="t('Tooltips.General Settings.Enable Tabs')"
        :title="t('Settings.General Settings.Enable Tabs')"
        :icon="['fas', 'horizontal-tabs']"
      />
      <template v-if="store.getters.getTabsEnabled">
        <FtSettingsRow
          :title="t('Settings.General Settings.New Tab Position.New Tab Position')"
          :icon="['fas', 'plus']"
        >
          <FtSelect
            hide-label
            :placeholder="t('Settings.General Settings.New Tab Position.New Tab Position')"
            :value="newTabPosition"
            setting-key="newTabPosition"
            :select-names="newTabPositionNames"
            :select-values="NEW_TAB_POSITION_VALUES"
            @change="newTabPosition = $event"
          />
        </FtSettingsRow>
        <FtSettingsRow
          :title="t('Settings.General Settings.Tab Close Focus.Tab Close Focus')"
          :description="tabCloseFocus === 'lastActiveTab' ? t('Settings.General Settings.Tab Close Focus.Last active tab Description') : ''"
          :icon="['fas', 'xmark']"
        >
          <FtSelect
            hide-label
            :placeholder="t('Settings.General Settings.Tab Close Focus.Tab Close Focus')"
            :value="tabCloseFocus"
            setting-key="tabCloseFocus"
            :select-names="tabCloseFocusNames"
            :select-values="TAB_CLOSE_FOCUS_VALUES"
            @change="tabCloseFocus = $event"
          />
        </FtSettingsRow>
      </template>
      <template v-if="USING_ELECTRON">
        <FtSettingSwitchRow
          v-if="store.getters.getTabsEnabled"
          setting="switchToNewTabs"
          :description="t('Settings.General Settings.Switch to New Tabs Description', { modifier: getLocalizedShortcut('ctrl') })"
          :tooltip="t('Tooltips.General Settings.Switch to New Tabs')"
          :title="t('Settings.General Settings.Switch to New Tabs')"
          :icon="['fas', 'arrow-up-right-from-square']"
        />
        <FtSettingSwitchRow
          setting="openDeepLinksInNewWindow"
          :description="t('Tooltips.General Settings.Open Deep Links In New Window')"
          :title="t('Settings.General Settings.Open Deep Links In New Window')"
          :icon="['fas', 'up-right-from-square']"
        />
        <FtSettingSwitchRow
          setting="closeWindowWithLastTab"
          :description="t('Tooltips.General Settings.Close Window With Last Tab')"
          :title="t('Settings.General Settings.Close Window With Last Tab')"
          :icon="['fas', 'rectangle-xmark']"
        />
      </template>
    </div>
    <FtRelatedSettings topic="tabs" />
  </FtSettingsSection>
  <FtSettingsSection
    :title="t('Settings.Categories.Appearance')"
    :icon="['fas', 'palette']"
  >
    <div class="settingsRows">
      <FtSettingsRow
        v-if="USING_ELECTRON"
        :title="t('Settings.Theme Settings.Tab Layout.Tab Layout')"
        :description="tabsOffHint"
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
          :disabled="!store.getters.getTabsEnabled"
          @change="store.dispatch('updateTabBarPosition', $event)"
        />
      </FtSettingsRow>
      <FtSettingSwitchRow
        setting="showTabIcons"
        :title="t('Settings.Theme Settings.Show Tab Icons')"
        :description="tabsOffHint"
        :icon="['fas', 'images']"
        :disabled="!store.getters.getTabsEnabled"
      >
        <template
          v-if="USING_ELECTRON && showTabIcons"
          #details
        >
          <FtButton
            class="loadTabIconsButton"
            :label="loadingTabIcons
              ? t('Settings.Theme Settings.Loading Missing Tab Icons')
              : t('Settings.Theme Settings.Load Missing Tab Icons')"
            :icon="['fas', 'download']"
            :disabled="loadingTabIcons || !hasMissingTabIcons"
            @click="loadTabIcons"
          />
        </template>
      </FtSettingSwitchRow>
      <FtSettingSwitchRow
        setting="showTabPreviews"
        :title="t('Settings.Theme Settings.Show Tab Previews')"
        :description="tabsOffHint"
        :icon="['fas', 'eye']"
        :disabled="!store.getters.getTabsEnabled"
      />
      <template v-if="USING_ELECTRON">
        <FtSettingSwitchRow
          setting="newTabButtonNextToTabs"
          :title="t('Settings.Theme Settings.Show New Tab Button Next to Tabs')"
          :description="tabsOffHint"
          :icon="['fas', 'plus']"
          :disabled="!store.getters.getTabsEnabled"
        />
        <FtSettingSwitchRow
          setting="toggleTabPlaybackWithIcon"
          :title="t('Settings.Theme Settings.Toggle Playback With Tab Icon')"
          :description="tabsOffHint || t('Tooltips.Theme Settings.Toggle Playback With Tab Icon')"
          :icon="['fas', 'play']"
          :disabled="!store.getters.getTabsEnabled"
        />
        <FtSettingSwitchRow
          setting="switchTabsOnMouseRelease"
          :title="t('Settings.Theme Settings.Switch Tabs on Mouse Release')"
          :description="tabsOffHint || t('Tooltips.Theme Settings.Switch Tabs on Mouse Release')"
          :icon="['fas', 'arrow-pointer']"
          :disabled="!store.getters.getTabsEnabled"
        />
        <FtSettingSwitchRow
          setting="switchTabsWithMouseWheel"
          :title="t('Settings.Theme Settings.Switch Tabs With Mouse Wheel')"
          :description="tabsOffHint || t('Tooltips.Theme Settings.Switch Tabs With Mouse Wheel', { modifier: getLocalizedShortcut('shift') })"
          :icon="['fas', 'computer-mouse']"
          :disabled="!store.getters.getTabsEnabled"
        />
        <FtSettingsRow
          :title="t('Settings.Theme Settings.Tab Loading Indicator.Tab Loading Indicator')"
          :description="tabsOffHint"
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
            :disabled="!store.getters.getTabsEnabled"
            @change="store.dispatch('updateTabLoadingIndicator', $event)"
          />
        </FtSettingsRow>
      </template>
      <FtSettingsRow
        :title="t('Settings.Theme Settings.Tab Width')"
        :description="tabsOffHint || t('Tooltips.Theme Settings.Tab Width')"
        :icon="['fas', 'right-left']"
      >
        <FtSlider
          hide-label
          :label="t('Settings.Theme Settings.Tab Width')"
          :default-value="fixedTabWidthSliderValue"
          setting-key="fixedTabWidth"
          :min-value="AUTO_TAB_WIDTH_SLIDER_VALUE"
          :max-value="MAX_FIXED_TAB_WIDTH"
          :step="FIXED_TAB_WIDTH_STEP"
          :min-value-label="t('Global.Auto')"
          :disabled="!store.getters.getTabsEnabled"
          value-extension="px"
          @input="previewFixedTabWidth"
          @change="updateFixedTabWidth"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="USING_ELECTRON && isVerticalTabBarPosition(tabBarPosition)"
        :title="t('Settings.Theme Settings.Vertical Tab Height')"
        :description="tabsOffHint"
        :icon="['fas', 'grip-lines']"
      >
        <FtSlider
          hide-label
          :label="t('Settings.Theme Settings.Vertical Tab Height')"
          :default-value="verticalTabHeight"
          setting-key="verticalTabHeight"
          :min-value="MIN_VERTICAL_TAB_HEIGHT"
          :max-value="MAX_VERTICAL_TAB_HEIGHT"
          :step="VERTICAL_TAB_HEIGHT_STEP"
          :disabled="!store.getters.getTabsEnabled"
          value-extension="px"
          @input="previewVerticalTabHeight"
          @change="verticalTabHeight = $event"
        />
      </FtSettingsRow>
    </div>
  </FtSettingsSection>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../../FtButton/FtButton.vue'
import FtRelatedSettings from '../../FtRelatedSettings/FtRelatedSettings.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingSwitchRow from '../../FtSettingSwitchRow/FtSettingSwitchRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSlider from '../../FtSlider/FtSlider.vue'

import store from '../../../store/index'
import { useSetting } from '../../../composables/useSetting'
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
import { getMissingTabAvatarTabs, loadMissingTabAvatars } from '../../../helpers/loadTabAvatars'
import { getLocalizedShortcut, showToast } from '../../../helpers/utils'

const USING_ELECTRON = !!process.env.IS_ELECTRON

const { t } = useI18n()

// The TV layout turns tabs off, and so does the switch above.
const tabsOffHint = computed(() => {
  if (store.getters.getTabsEnabled) return ''
  if (store.getters.getTvLayout) {
    return t('Settings.Turn Off Elsewhere', {
      setting: t('Settings.Theme Settings.TV Layout'),
      location: t('Settings.Categories.Appearance')
    })
  }
  return t('Settings.Turn On Above', { setting: t('Settings.General Settings.Enable Tabs') })
})

const NEW_TAB_POSITION_VALUES = ['end', 'afterCurrent', 'afterCurrentInOrder']

const newTabPositionNames = computed(() => [
  t('Settings.General Settings.New Tab Position.At the end'),
  t('Settings.General Settings.New Tab Position.After current tab'),
  t('Settings.General Settings.New Tab Position.After current tab in opened order')
])

const newTabPosition = useSetting('newTabPosition')

const TAB_CLOSE_FOCUS_VALUES = ['lastActiveTab', 'nextTab', 'previousTab']

const tabCloseFocusNames = computed(() => [
  t('Settings.General Settings.Tab Close Focus.Last active tab'),
  t('Settings.General Settings.Tab Close Focus.Next tab in tab order'),
  t('Settings.General Settings.Tab Close Focus.Previous tab in tab order')
])

const tabCloseFocus = useSetting('tabCloseFocus')

const tabBarPositionNames = computed(() => [
  t('Settings.Theme Settings.Tab Layout.Horizontal Top'),
  t('Settings.Theme Settings.Tab Layout.Horizontal Bottom'),
  t('Settings.Theme Settings.Tab Layout.Vertical Left'),
  t('Settings.Theme Settings.Tab Layout.Vertical Right')
])

const tabBarPosition = computed(() => normalizeTabBarPosition(store.getters.getTabBarPosition))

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
  store.dispatch('previewSetting', { settingId: 'fixedTabWidth', value: tabWidthFromSlider(value) })
}

/**
 * @param {number} value
 */
function updateFixedTabWidth(value) {
  store.dispatch('updateFixedTabWidth', tabWidthFromSlider(value))
}

const verticalTabHeight = useSetting('verticalTabHeight')

/**
 * @param {number} value
 */
function previewVerticalTabHeight(value) {
  store.dispatch('previewSetting', { settingId: 'verticalTabHeight', value })
}
</script>

<style scoped>
/* Buttons that act on a row's setting sit below its text. */
.loadTabIconsButton {
  margin-block-start: 8px;
  margin-inline-start: 0;
}
</style>
