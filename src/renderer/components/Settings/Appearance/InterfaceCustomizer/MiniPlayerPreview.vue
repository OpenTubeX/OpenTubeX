<template>
  <div
    class="miniPlayerPreview"
    :class="layout"
  >
    <div class="previewWindow">
      <div
        class="previewPage"
        aria-hidden="true"
      >
        <div
          v-for="card in 6"
          :key="card"
          class="previewCard"
        >
          <span class="previewThumbnail" />
          <span class="previewLine" />
          <span class="previewLine short" />
        </div>
      </div>
      <div
        v-if="layout === 'desktop'"
        class="previewFloating"
      >
        <PreviewVideo />
        <span class="previewHandle" />
        <span class="previewSurface previewReturn">
          <FtIcon
            :icon="['fas', 'angle-up']"
          />
        </span>
        <span
          v-if="controls.includes('title')"
          class="previewFloatingTitle"
          data-preview-mini-player-title
        >{{ t('Settings.Interface Customizer.Example Video Title') }}</span>
        <div class="previewFloatingRow">
          <div
            v-for="group in floatingGroups"
            :key="group.id"
            class="previewFloatingButtons"
            :class="group.id"
          >
            <span
              v-if="group.id === 'start' && controls.includes('volume')"
              class="previewSurface previewVolume"
              data-preview-mini-player-control="volume"
            >
              <FtIcon
                :icon="['fas', 'volume-high']"
              />
            </span>
            <span
              v-for="button in group.buttons"
              :key="button.id"
              class="previewSurface"
              :class="{ previewPlay: button.id === 'playPause' }"
              :title="button.label"
              :data-preview-mini-player-control="button.id"
            >
              <FtIcon
                :icon="button.id === 'playPause' ? ['fas', 'pause'] : button.icon"
              />
            </span>
          </div>
        </div>
        <span class="previewSeek" />
      </div>
      <div
        v-else
        class="previewBar"
        :class="{ singleRow, untitled: !controls.includes('title') }"
        :style="{
          '--preview-buttons': buttons.length,
          '--mini-before': buttonsBeforePlay,
          '--mini-after': buttons.length - buttonsBeforePlay - 1
        }"
      >
        <span class="previewBarProgress" />
        <PreviewVideo class="previewBarThumbnail" />
        <div
          v-if="controls.includes('title')"
          class="previewBarDetails"
          data-preview-mini-player-title
        >
          <span class="previewBarTitle">{{ t('Settings.Interface Customizer.Example Video Title') }}</span>
          <span class="previewLine short" />
        </div>
        <div
          class="previewBarButtons"
          :class="{ miniBarButtons: !singleRow || !controls.includes('title') }"
        >
          <span
            v-for="button in buttons"
            :key="button.id"
            :class="{ 'previewPlay miniBarPlay': button.id === 'playPause' }"
            :title="button.label"
            :data-preview-mini-player-control="button.id"
          >
            <FtIcon
              :icon="button.id === 'playPause' ? ['fas', 'pause'] : button.icon"
            />
          </span>
        </div>
      </div>
      <div
        v-if="layout === 'mobile'"
        class="previewBottomBar"
        aria-hidden="true"
      >
        <span
          v-for="item in 4"
          :key="item"
        />
      </div>
    </div>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import PreviewVideo from './PreviewVideo.vue'

import store from '../../../../store/index'
import { getMiniPlayerButtons, MINI_PLAYER_BUTTON_DEFINITIONS, phoneMiniPlayerFitsOneRow } from '../../../../helpers/miniPlayerControls'

const props = defineProps({
  /** 'desktop' for the floating mini player, 'mobile' for the bar of the mobile apps */
  layout: {
    type: String,
    required: true
  }
})

const { t } = useI18n()

const controls = computed(() => props.layout === 'mobile'
  ? store.getters.getPhoneMiniPlayerControls
  : store.getters.getFloatingMiniPlayerControls)
const buttons = computed(() => getMiniPlayerButtons(controls.value).map(id => {
  const { icon, labelKey } = MINI_PLAYER_BUTTON_DEFINITIONS.find(button => button.id === id)
  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
  return { id, icon, label: t(labelKey) }
}))
// Like in the mini players, play/pause stays between the buttons before and after it.
const buttonsBeforePlay = computed(() => buttons.value.findIndex(button => button.id === 'playPause'))
const floatingGroups = computed(() => {
  const center = buttonsBeforePlay.value
  return [
    { id: 'start', buttons: buttons.value.slice(0, center) },
    { id: 'center', buttons: buttons.value.slice(center, center + 1) },
    { id: 'end', buttons: buttons.value.slice(center + 1) },
  ]
})
const singleRow = computed(() => phoneMiniPlayerFitsOneRow(controls.value))
</script>

<style scoped src="./previewCards.css" />
<style scoped src="./MiniPlayerPreview.css" />
<style scoped src="../../../FtShakaVideoPlayer/overlays/miniBarButtons.css" />
