<template>
  <FtSettingsSection
    :title="`${t('Settings.Player Settings.Voice-over Translation.Title')} ${t('Settings.Player Settings.Voice-over Translation.Attribution')}`"
    :icon="['fas', 'headphones']"
  >
    <div class="settingsRows">
      <FtSettingSwitchRow
        setting="useVoiceOverTranslation"
        :description="t('Tooltips.Player Settings.Voice-over Translation')"
        :title="t('Settings.Player Settings.Voice-over Translation.Enable')"
        :icon="['fas', 'headphones']"
      />
      <FtSettingSwitchRow
        v-if="useVoiceOverTranslation"
        setting="voiceOverTranslationPrepareInBackground"
        :description="t('Settings.Player Settings.Voice-over Translation.Background Preparation Tooltip')"
        :title="t('Settings.Player Settings.Voice-over Translation.Prepare in Background')"
        :icon="['fas', 'downloading']"
      />
      <FtSettingSelectRow
        v-if="useVoiceOverTranslation"
        setting="voiceOverTranslationLanguage"
        :title="t('Settings.Player Settings.Voice-over Translation.Language')"
        :icon="['fas', 'language']"
        :value="voiceOverTranslationLanguage"
        :select-names="voiceOverTranslationLanguageNames"
        :select-values="VOICE_OVER_TRANSLATION_LANGUAGE_VALUES"
      />
      <FtSettingSliderRow
        v-if="useVoiceOverTranslation"
        setting="voiceOverTranslationVolume"
        :title="t('Settings.Player Settings.Voice-over Translation.Voice Volume')"
        :icon="['fas', 'volume-high']"
        :min-value="0"
        :max-value="100"
        :step="1"
        value-extension="%"
      />
      <FtSettingSliderRow
        v-if="useVoiceOverTranslation"
        setting="voiceOverTranslationOriginalVolume"
        :title="t('Settings.Player Settings.Voice-over Translation.Original Volume')"
        :icon="['fas', 'volume-low']"
        :min-value="0"
        :max-value="100"
        :step="1"
        value-extension="%"
      />
    </div>
    <p
      class="voiceOverTranslationLanguageHint"
      :class="{ disabled: !useVoiceOverTranslation }"
    >
      {{ t('Settings.Player Settings.Voice-over Translation.Supported Source Languages') }}
    </p>
  </FtSettingsSection>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingSelectRow from '../../FtSettingSelectRow/FtSettingSelectRow.vue'
import FtSettingSliderRow from '../../FtSettingSliderRow/FtSettingSliderRow.vue'
import FtSettingSwitchRow from '../../FtSettingSwitchRow/FtSettingSwitchRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'

import store from '../../../store/index'

const { t } = useI18n()

const useVoiceOverTranslation = computed(() => store.getters.getUseVoiceOverTranslation)
const VOICE_OVER_TRANSLATION_LANGUAGE_VALUES = ['en', 'ru', 'kk']
const voiceOverTranslationLanguageNames = computed(() => [
  t('Settings.Player Settings.Voice-over Translation.English'),
  t('Settings.Player Settings.Voice-over Translation.Russian'),
  t('Settings.Player Settings.Voice-over Translation.Kazakh')
])
const voiceOverTranslationLanguage = computed(() => {
  const language = store.getters.getVoiceOverTranslationLanguage
  return VOICE_OVER_TRANSLATION_LANGUAGE_VALUES.includes(language) ? language : 'en'
})

</script>

<style scoped>
.voiceOverTranslationLanguageHint {
  margin-block: 1rem 0;
  padding-inline: 20px;
  user-select: none;
  color: var(--secondary-text-color);
  font-size: 0.9em;
  text-align: center;
}

.voiceOverTranslationLanguageHint.disabled {
  opacity: 0.38;
}
</style>
