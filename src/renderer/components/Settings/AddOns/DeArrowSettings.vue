<template>
  <FtSettingsSection
    :title="$t('Settings.SponsorBlock Settings.DeArrow Settings')"
    :icon="['fac', 'dearrow']"
  >
    <div class="settingsRows">
      <FtSettingsRow
        :description="$t('Tooltips.SponsorBlock Settings.UseDeArrowTitles')"
        :title="$t('Settings.SponsorBlock Settings.UseDeArrowTitles')"
        :icon="['fas', 'font']"
      >
        <FtToggleSwitch
          :label="$t('Settings.SponsorBlock Settings.UseDeArrowTitles')"
          hide-label
          :default-value="useDeArrowTitles"
          setting-key="useDeArrowTitles"
          @change="handleUpdateUseDeArrowTitles"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :description="$t('Tooltips.SponsorBlock Settings.UseDeArrowThumbnails')"
        :title="$t('Settings.SponsorBlock Settings.UseDeArrowThumbnails')"
        :icon="['fas', 'images']"
      >
        <FtToggleSwitch
          :label="$t('Settings.SponsorBlock Settings.UseDeArrowThumbnails')"
          hide-label
          :default-value="useDeArrowThumbnails"
          setting-key="useDeArrowThumbnails"
          @change="handleUpdateUseDeArrowThumbnails"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :description="$t('Tooltips.SponsorBlock Settings.Always Show DeArrow Badge')"
        :title="$t('Settings.SponsorBlock Settings.Always Show DeArrow Badge')"
        :icon="['fac', 'dearrow']"
      >
        <FtToggleSwitch
          :label="$t('Settings.SponsorBlock Settings.Always Show DeArrow Badge')"
          hide-label
          :default-value="showDeArrowBadge"
          setting-key="showDeArrowBadge"
          @change="handleUpdateShowDeArrowBadge"
        />
      </FtSettingsRow>
    </div>
    <FtAdvancedSettings>
      <FtFlexBox>
        <FtInput
          ref="deArrowThumbnailGeneratorUrl"
          :icon="['fas', 'link']"
          :label="$t('Settings.SponsorBlock Settings[\'DeArrow Thumbnail Generator API Url (Default is https://dearrow-thumb.ajay.app)\']')"
          placeholder="https://dearrow-thumb.ajay.app"
          :supporting-text="$t('Form Inputs.Default Value', { value: 'https://dearrow-thumb.ajay.app' })"
          :show-action-button="false"
          :show-label="true"
          :value="deArrowThumbnailGeneratorUrl"
          setting-key="deArrowThumbnailGeneratorUrl"
          @blur="handleUpdateDeArrowThumbnailGeneratorUrl"
        />
      </FtFlexBox>
    </FtAdvancedSettings>
  </FtSettingsSection>
</template>

<script setup>
import { computed, useTemplateRef } from 'vue'

import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import FtInput from '../../FtInput/FtInput.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtAdvancedSettings from '../../FtAdvancedSettings/FtAdvancedSettings.vue'

import store from '../../../store/index'

/** @type {import('vue').ComputedRef<boolean>} */
const useDeArrowTitles = computed(() => store.getters.getUseDeArrowTitles)

/** @type {import('vue').ComputedRef<boolean>} */
const useDeArrowThumbnails = computed(() => store.getters.getUseDeArrowThumbnails)

/** @type {import('vue').ComputedRef<boolean>} */
const showDeArrowBadge = computed(() => store.getters.getShowDeArrowBadge)

/** @type {import('vue').ComputedRef<string>} */
const deArrowThumbnailGeneratorUrl = computed(() => store.getters.getDeArrowThumbnailGeneratorUrl)

const deArrowThumbnailGeneratorUrlRef = useTemplateRef('deArrowThumbnailGeneratorUrl')

/**
 * @param {boolean} value
 */
function handleUpdateUseDeArrowTitles(value) {
  store.dispatch('updateUseDeArrowTitles', value)
}

/**
 * @param {boolean} value
 */
function handleUpdateUseDeArrowThumbnails(value) {
  store.dispatch('updateUseDeArrowThumbnails', value)
}

/**
 * @param {boolean} value
 */
function handleUpdateShowDeArrowBadge(value) {
  store.dispatch('updateShowDeArrowBadge', value)
}

/**
 * @param {string} value
 */
function handleUpdateDeArrowThumbnailGeneratorUrl(value) {
  const cleanValue = value
    .replace(/\/+$/, '')
    .replace(/\/api$/, '')
  store.dispatch('updateDeArrowThumbnailGeneratorUrl', cleanValue)

  if (cleanValue !== value) {
    deArrowThumbnailGeneratorUrlRef.value?.setText(cleanValue)
  }
}
</script>
