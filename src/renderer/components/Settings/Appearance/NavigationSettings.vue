<template>
  <FtSettingsSection
    :title="t('Settings.Theme Settings.Sections.Side Bar and Header')"
    :icon="['fas', 'bars']"
  >
    <div class="settingsRows">
      <!-- The bottom navigation bar's options are in the navigation customizer. -->
      <InterfaceCustomizer
        subpage="customize-navigation"
        :title="t('Settings.General Settings.Navigation.Customize Navigation')"
        :icon="['fas', 'compass']"
        :tab-ids="['navigation']"
      />
      <InterfaceCustomizer
        subpage="customize-quick-settings"
        :title="t('Settings.Quick Settings.Customize Quick Settings')"
        :icon="['fas', 'sliders']"
        :tab-ids="['quickSettings']"
      />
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
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingSwitchRow from '../../FtSettingSwitchRow/FtSettingSwitchRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSlider from '../../FtSlider/FtSlider.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import InterfaceCustomizer from './InterfaceCustomizer/InterfaceCustomizer.vue'

import store from '../../../store/index'

const { t } = useI18n()

const IS_CAPACITOR = !!process.env.IS_CAPACITOR
/** @type {boolean} */
const usingElectron = process.env.IS_ELECTRON

/** @type {import('vue').ComputedRef<boolean>} */
const expandSideBar = computed(() => store.getters.getExpandSideBar)

/**
 * @param {boolean} value
 */
function handleExpandSideBar(value) {
  if (store.getters.getIsSideNavOpen !== value) {
    store.commit('toggleSideNav')
  }

  store.dispatch('updateExpandSideBar', value)
}

const visibleSearchSuggestions = computed(() => store.getters.getVisibleSearchSuggestions)
</script>
