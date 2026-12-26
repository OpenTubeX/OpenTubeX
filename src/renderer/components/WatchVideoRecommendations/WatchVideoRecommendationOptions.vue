<template>
  <FtIconButton
    class="recommendationOptions"
    :title="t('Display Label', { label: t('Up Next'), value: t('Video.More Options') })"
    force-dropdown
    mobile-sheet
    dropdown-position-x="left"
    dropdown-portal
    dropdown-class="recommendationOptionsPopover"
    theme="base-no-default"
  >
    <RecommendationOptionsSheet :title="t('Up Next')">
      <div class="recommendationSettings">
        <RecommendationSavedChoice v-model="hideSaved" />
        <div class="recommendationToggles">
          <FtToggleSwitch
            :label="t('Home Page.Hide subscribed channels')"
            :description="t('Home Page.Hide subscribed channels description')"
            :icon="['fas', 'subscriptions']"
            :default-value="hideSubscribed"
            compact
            trailing
            controlled
            @change="value => store.dispatch('updateHideSubscribedInUpNext', value)"
          />
        </div>
      </div>
    </RecommendationOptionsSheet>
  </FtIconButton>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'
import RecommendationOptionsSheet from '../RecommendationOptionsSheet.vue'
import RecommendationSavedChoice from '../RecommendationSavedChoice.vue'
import { useSetting } from '../../composables/useSetting'
import store from '../../store/index'

const { t } = useI18n()
const hideSaved = useSetting('hideSavedInUpNext')
const hideSubscribed = computed(() => store.getters.getHideSubscribedInUpNext)
</script>

<style src="../recommendationOptions.css" />
