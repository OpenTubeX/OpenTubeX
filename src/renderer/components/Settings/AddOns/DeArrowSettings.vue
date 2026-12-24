<template>
  <FtSettingsSection
    :title="$t('Settings.SponsorBlock Settings.DeArrow Settings')"
    :icon="['fac', 'dearrow']"
  >
    <div class="settingsRows">
      <FtSettingSwitchRow
        setting="useDeArrowTitles"
        :description="$t('Tooltips.SponsorBlock Settings.UseDeArrowTitles')"
        :title="$t('Settings.SponsorBlock Settings.UseDeArrowTitles')"
        :icon="['fas', 'font']"
      />
      <FtSettingSwitchRow
        setting="useDeArrowThumbnails"
        :description="$t('Tooltips.SponsorBlock Settings.UseDeArrowThumbnails')"
        :title="$t('Settings.SponsorBlock Settings.UseDeArrowThumbnails')"
        :icon="['fas', 'images']"
      />
      <FtSettingSwitchRow
        setting="showDeArrowBadge"
        :description="$t('Settings.SponsorBlock Settings.Always Show DeArrow Badge Description')"
        :tooltip="$t('Tooltips.SponsorBlock Settings.Always Show DeArrow Badge')"
        :title="$t('Settings.SponsorBlock Settings.Always Show DeArrow Badge')"
        :icon="['fac', 'dearrow']"
      />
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

import FtSettingSwitchRow from '../../FtSettingSwitchRow/FtSettingSwitchRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtInput from '../../FtInput/FtInput.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtAdvancedSettings from '../../FtAdvancedSettings/FtAdvancedSettings.vue'

import store from '../../../store/index'

/** @type {import('vue').ComputedRef<string>} */
const deArrowThumbnailGeneratorUrl = computed(() => store.getters.getDeArrowThumbnailGeneratorUrl)

const deArrowThumbnailGeneratorUrlRef = useTemplateRef('deArrowThumbnailGeneratorUrl')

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
