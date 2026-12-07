<template>
  <FtSettingsSection
    :title="$t('Settings.Return YouTube Dislike Settings.Return YouTube Dislike Settings')"
    :icon="['fas', 'thumbs-down']"
  >
    <div class="settingsRows">
      <FtSettingsRow
        :title="$t('Settings.Return YouTube Dislike Settings.Enable Return YouTube Dislike')"
        :description="$t('Settings.Return YouTube Dislike Settings.Enable Return YouTube Dislike Description')"
        :icon="['fas', 'thumbs-down']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Return YouTube Dislike Settings.Enable Return YouTube Dislike')"
          hide-label
          :default-value="useReturnYoutubeDislikes"
          setting-key="useReturnYouTubeDislikes"
          @change="handleUpdateUseReturnYoutubeDislike"
        />
      </FtSettingsRow>
    </div>
    <FtAdvancedSettings
      v-if="useReturnYoutubeDislikes"
    >
      <FtFlexBox>
        <FtInput
          :icon="['fas', 'link']"
          :label="$t('Settings.Return YouTube Dislike Settings.Return YouTube Dislike Url')"
          placeholder="https://ryd-proxy.kavin.rocks"
          :supporting-text="$t('Form Inputs.Default Value', { value: 'https://ryd-proxy.kavin.rocks' })"
          :show-action-button="false"
          :show-label="true"
          :data-list="returnYoutubeDislikesInstances"
          :value="returnYoutubeDislikesUrl"
          setting-key="returnYouTubeDislikesUrl"
          @input="handleUpdateReturnYouTubeDislikesUrl"
        />
      </FtFlexBox>
    </FtAdvancedSettings>
  </FtSettingsSection>
</template>

<script setup>
import { computed } from 'vue'

import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import FtInput from '../../FtInput/FtInput.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtAdvancedSettings from '../../FtAdvancedSettings/FtAdvancedSettings.vue'

import store from '../../../store/index'
import { getRYDInstances } from '../../../helpers/returnyoutubedislike'

/** @type {import('vue').ComputedRef<boolean>} */
const useReturnYoutubeDislikes = computed(() => store.getters.getUseReturnYouTubeDislikes)

/** @type {import('vue').ComputedRef<string>} */
const returnYoutubeDislikesUrl = computed(() => store.getters.getReturnYouTubeDislikesUrl)

const returnYoutubeDislikesInstances = getRYDInstances()

/**
 * @param {boolean} value
 */
function handleUpdateUseReturnYoutubeDislike(value) {
  store.dispatch('updateUseReturnYouTubeDislikes', value)
}

/**
 * @param {string} value
 */
function handleUpdateReturnYouTubeDislikesUrl(value) {
  const cleaned = value
    .replace(/\/$/, '')
    .replace(/\/votes$/i, '')
  store.dispatch('updateReturnYouTubeDislikesUrl', cleaned)
}
</script>
