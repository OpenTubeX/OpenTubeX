<!-- The mobile apps' mini player bar. -->
<template>
  <Teleport
    to="#cross-tab-mini-player-layer"
    :disabled="!scrollMiniPlayerDragStyle && !scrollMiniPlayerAnimating"
  >
    <div
      v-if="mobileMiniBar && !scrollMiniPlayerDismissed &&
        (scrollMiniPlayerActive || scrollMiniPlayerDragStyle || scrollMiniPlayerAnimating)"
      ref="mobileMiniBarOverlay"
      class="mobileMiniBarOverlay"
      data-focus-group
      :class="{
        mobileMiniBarMorphOverlay: scrollMiniPlayerDragStyle || scrollMiniPlayerAnimating,
        mobileMiniBarDismissible: mobileMiniBarCanDismiss,
        mobileMiniBarSingleRow,
        mobileMiniBarUntitled: !phoneMiniPlayerControls.includes('title'),
        mobileMiniBarRestoring: scrollMiniPlayerDragStyle
          ? scrollMiniPlayerActive
          : scrollMiniPlayerAnimating && !scrollMiniPlayerActive
      }"
      :style="[mobileMiniBarOverlayStyle, {
        '--mobile-mini-buttons': phoneMiniPlayerButtons.length,
        '--mini-before': buttonsBeforePlay,
        '--mini-after': phoneMiniPlayerButtons.length - buttonsBeforePlay - 1
      }]"
    >
      <div
        class="mobileMiniBarProgress"
        :class="{ mobileMiniBarSeekLocked: scrollMiniPlayerActive && phoneMiniPlayerControls.includes('lockSeekBar') }"
        @pointerdown.stop
        @click.stop
      >
        <!-- renderMiniPlayerProgress writes the progress, so playback does not re-render the player -->
        <div
          ref="mobileMiniBarProgressFill"
          aria-hidden="true"
        />
        <input
          v-if="scrollMiniPlayerActive"
          ref="mobileMiniBarSeekInput"
          class="mobileMiniBarSeek"
          :class="{ mobileMiniBarSeeking }"
          type="range"
          min="0"
          max="100"
          step="0.1"
          :disabled="miniPlayerSeekBarDisabled"
          :aria-label="mobileMiniBarSeekLabel"
          @input="handleMobileMiniBarSeekInput"
          @pointerdown.stop="startMobileMiniBarSeek"
          @pointerup="mobileMiniBarSeeking = false"
          @pointercancel="mobileMiniBarSeeking = false"
          @lostpointercapture="mobileMiniBarSeeking = false"
          @blur="mobileMiniBarSeeking = false"
          @keydown="stopKeyExceptRemoteNavigation"
          @click.stop
        >
      </div>
      <button
        v-if="scrollMiniPlayerActive"
        type="button"
        class="mobileMiniBarReturn"
        :disabled="mobileMiniBarControlsDisabled"
        :aria-label="scrollMiniPlayerDetached
          ? $t('Video.Player.Scroll Mini Player.Return to Video Tab')
          : $t('Video.Player.Scroll Mini Player.Back to Top')"
        @click.stop.prevent="scrollMiniScrollToTop"
      />
      <div
        v-if="phoneMiniPlayerControls.includes('title')"
        class="mobileMiniBarDetails"
      >
        <span
          class="mobileMiniBarTitle"
          dir="auto"
        >{{ title }}</span>
        <span class="mobileMiniBarUploader">
          <span dir="auto">{{ channelName }}</span>
        </span>
      </div>
      <button
        v-if="mobileMiniBarCanDismiss"
        type="button"
        class="mobileMiniBarDismiss"
        :disabled="mobileMiniBarControlsDisabled"
        :aria-label="$t('Video.Player.Scroll Mini Player.Hide')"
        @click.stop.prevent="dismissMobileMiniPlayer"
      >
        <ft-icon
          :icon="['fas', 'xmark']"
        />
      </button>
      <div
        class="mobileMiniBarPlayback"
        :class="{ miniBarButtons: !mobileMiniBarSingleRow || !phoneMiniPlayerControls.includes('title') }"
        @pointerdown.stop
        @keydown="stopKeyExceptRemoteNavigation"
      >
        <template
          v-for="control in phoneMiniPlayerButtons"
          :key="control"
        >
          <button
            v-if="control === 'playPause'"
            type="button"
            class="mobileMiniBarPlayPause miniBarPlay"
            :disabled="mobileMiniBarControlsDisabled"
            :aria-label="playbackEnded ? replayLabel : scrollMiniIsPaused ? $t('Video.Player.Scroll Mini Player.Play') : $t('Video.Player.Scroll Mini Player.Pause')"
            @click.stop.prevent="scrollMiniTogglePlayPause"
          >
            <ft-icon
              :icon="['fas', playbackEnded ? 'replay' : scrollMiniIsPaused ? 'play' : 'pause']"
            />
          </button>
          <button
            v-else
            type="button"
            :class="`mobileMiniBar-${control}`"
            :disabled="MINI_PLAYER_SEEK_BUTTONS.has(control) ? mobileMiniBarSeekDisabled : mobileMiniBarControlsDisabled"
            :aria-label="getMiniPlayerButtonLabel(control)"
            @click.stop.prevent="runMiniPlayerButton(control)"
          >
            <ft-icon
              :icon="MINI_PLAYER_BUTTONS[control].icon"
            />
          </button>
        </template>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { computed } from 'vue'

import { stopKeyExceptRemoteNavigation } from '../../../helpers/gamepadNavigation'
import { MINI_PLAYER_BUTTONS, MINI_PLAYER_SEEK_BUTTONS } from '../opentubex/useMiniPlayerButtons'

const props = defineProps({
  /** @type {import('vue').PropType<import('../opentubex/useMobileGestures').MobileGestures>} */
  gestures: { type: Object, required: true },
  /** @type {import('vue').PropType<import('../opentubex/useMiniPlayerButtons').MiniPlayerButtons>} */
  miniPlayerButtons: { type: Object, required: true },
  /** @type {import('vue').PropType<import('../opentubex/usePlayerLocale').PlayerLocale>} */
  playerLocale: { type: Object, required: true },
  /** @type {import('vue').PropType<ReturnType<typeof import('../opentubex/useScrollMiniPlayer').useScrollMiniPlayer>>} */
  scrollMiniPlayer: { type: Object, required: true },
  title: {
    type: String,
    default: ''
  },
  channelName: {
    type: String,
    default: ''
  },
  playbackEnded: { type: Boolean, required: true },
})

const { mobileMiniBarControlsDisabled, dismissMobileMiniPlayer } = props.gestures

const {
  phoneMiniPlayerButtons,
  mobileMiniBarSeeking,
  mobileMiniBarSeekDisabled,
  miniPlayerSeekBarDisabled,
  handleMobileMiniBarSeekInput,
  startMobileMiniBarSeek,
  getMiniPlayerButtonLabel,
  runMiniPlayerButton,
  mobileMiniBarProgressFill,
  mobileMiniBarSeekInput,
} = props.miniPlayerButtons

const { mobileMiniBarSeekLabel, replayLabel } = props.playerLocale

const {
  scrollMiniPlayerDragStyle,
  scrollMiniPlayerAnimating,
  mobileMiniBar,
  scrollMiniPlayerDismissed,
  scrollMiniPlayerActive,
  mobileMiniBarCanDismiss,
  mobileMiniBarSingleRow,
  phoneMiniPlayerControls,
  mobileMiniBarOverlayStyle,
  scrollMiniPlayerDetached,
  scrollMiniScrollToTop,
  scrollMiniIsPaused,
  scrollMiniTogglePlayPause,
  mobileMiniBarOverlay,
} = props.scrollMiniPlayer

const buttonsBeforePlay = computed(() => phoneMiniPlayerButtons.value.indexOf('playPause'))
</script>

<style scoped src="./MobileMiniBar.css" />
<style scoped src="./miniBarButtons.css" />
