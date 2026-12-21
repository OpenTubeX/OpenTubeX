<template>
  <FtIconButton
    class="recommendationOptions"
    :title="t('Display Label', { label: t('YouTube Account.Recommendations'), value: t('Video.More Options') })"
    force-dropdown
    mobile-sheet
    dropdown-position-x="left"
    dropdown-portal
    dropdown-class="recommendationOptionsPopover"
    theme="base-no-default"
  >
    <RecommendationOptionsSheet :title="t('YouTube Account.Recommendations')">
      <div class="youtubeRecommendationSettings">
        <FtToggleSwitch
          :label="t('Home Page.Show in full on the overview')"
          :description="fullLocked ? t('Home Page.Show in full on the overview only section description') : t('Home Page.Show in full on the overview description')"
          :icon="['fas', 'border-all']"
          :default-value="full"
          :disabled="fullLocked"
          compact
          trailing
          controlled
          @change="value => emit('update:full', value)"
        />
        <FtToggleSwitch
          :label="t('Home Page.Hide music')"
          :description="t('Home Page.Hide music description')"
          :icon="['fas', 'music']"
          :default-value="hideMusic"
          compact
          trailing
          controlled
          @change="value => store.dispatch('updateHideMusicInYouTubeRecommendations', value)"
        />
        <FtToggleSwitch
          :label="t('Home Page.Hide subscribed channels')"
          :description="t('Home Page.Hide subscribed channels description')"
          :icon="['fas', 'subscriptions']"
          :default-value="hideSubscribed"
          compact
          trailing
          controlled
          @change="value => store.dispatch('updateHideSubscribedInYouTubeRecommendations', value)"
        />
      </div>
    </RecommendationOptionsSheet>
  </FtIconButton>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import FtIconButton from '../../components/FtIconButton/FtIconButton.vue'
import FtToggleSwitch from '../../components/FtToggleSwitch/FtToggleSwitch.vue'
import RecommendationOptionsSheet from '../../components/RecommendationOptionsSheet.vue'
import store from '../../store/index'

defineProps({
  /** Whether the overview shows the whole feed instead of a row */
  full: { type: Boolean, required: true },
  /** Home shows only this section, which then always shows in full */
  fullLocked: { type: Boolean, default: false },
})
const emit = defineEmits(['update:full'])
const { t } = useI18n()
const hideMusic = computed(() => store.getters.getHideMusicInYouTubeRecommendations)
const hideSubscribed = computed(() => store.getters.getHideSubscribedInYouTubeRecommendations)
</script>

<style src="../../components/recommendationOptions.css" />
