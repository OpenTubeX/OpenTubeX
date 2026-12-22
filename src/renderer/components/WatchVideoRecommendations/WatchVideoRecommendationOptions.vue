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
        <div
          class="recommendationSavedVideos"
          role="radiogroup"
          :aria-labelledby="`${id}-saved`"
        >
          <div
            :id="`${id}-saved`"
            class="recommendationSettingHeading"
          >
            {{ t('Home Page.Hide saved videos') }}
          </div>
          <div class="recommendationChoices">
            <label
              v-for="choice in savedChoices"
              :key="choice.value"
              class="recommendationChoice"
            >
              <input
                type="radio"
                :name="`${id}-saved`"
                :value="choice.value"
                :checked="hideSaved === choice.value"
                @change="store.dispatch('updateHideSavedInUpNext', choice.value)"
              >
              <span>
                <FtIcon
                  :icon="choice.icon"
                  aria-hidden="true"
                />
                {{ choice.label }}
              </span>
            </label>
          </div>
        </div>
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
import { FtIcon } from '@opentubex/icons'
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'
import RecommendationOptionsSheet from '../RecommendationOptionsSheet.vue'
import store from '../../store/index'

const { t } = useI18n()
const id = useId()
const hideSaved = computed(() => store.getters.getHideSavedInUpNext)
const hideSubscribed = computed(() => store.getters.getHideSubscribedInUpNext)
const savedChoices = computed(() => [
  { label: t('Home Page.Hide saved off'), icon: ['fas', 'eye'], value: 'off' },
  { label: t('Home Page.Hide saved favorites and Watch Later'), icon: ['fas', 'heart'], value: 'favoritesAndWatchLater' },
  { label: t('Home Page.Hide saved all playlists'), icon: ['fas', 'bookmark'], value: 'allPlaylists' },
])
</script>

<style src="../recommendationOptions.css" />
