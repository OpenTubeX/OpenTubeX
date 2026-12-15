<template>
  <FtIconButton
    class="recommendationOptions"
    :title="t('Display Label', { label: t('YouTube Account.Recommendations'), value: t('Video.More Options') })"
    force-dropdown
    dropdown-position-x="left"
    dropdown-portal
    dropdown-class="recommendationOptionsPopover"
    theme="base-no-default"
  >
    <div class="youtubeRecommendationSettings">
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
  </FtIconButton>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import FtIconButton from '../../components/FtIconButton/FtIconButton.vue'
import FtToggleSwitch from '../../components/FtToggleSwitch/FtToggleSwitch.vue'
import store from '../../store/index'

const { t } = useI18n()
const hideMusic = computed(() => store.getters.getHideMusicInYouTubeRecommendations)
const hideSubscribed = computed(() => store.getters.getHideSubscribedInYouTubeRecommendations)
</script>

<style src="../../components/recommendationOptions.css" />
