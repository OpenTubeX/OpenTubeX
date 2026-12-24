<!-- The buttons at the top of a Short. -->
<template>
  <div
    v-if="shortsPlayer"
    class="shortsTopControls shaka-no-propagation shaka-show-controls-on-mouse-over"
    @dblclick.stop.prevent
  >
    <div class="shortsTopControlsGroup">
      <button
        type="button"
        class="shortsTopControl"
        :aria-label="shortsPaused
          ? $t('Video.Player.Scroll Mini Player.Play')
          : $t('Video.Player.Scroll Mini Player.Pause')"
        @click.stop="togglePlayback"
      >
        <svg
          v-if="playbackEnded"
          class="shortsReplayIcon"
          viewBox="0 -960 960 960"
          aria-hidden="true"
        >
          <path :d="replayIcon" />
        </svg>
        <ft-icon
          v-else
          :icon="['fas', shortsPaused ? 'play' : 'pause']"
        />
      </button>
      <div class="shortsVolumeControl">
        <button
          type="button"
          class="shortsTopControl"
          :aria-label="$t('KeyboardShortcutPrompt.Mute')"
          @click.stop="toggleShortsMuted"
        >
          <ft-icon :icon="['fas', shortsMuted ? 'volume-xmark' : 'volume-high']" />
        </button>
        <!-- The volume updates without rendering the player again. -->
        <LiveRegion>
          <div
            class="shaka-range-container shortsVolumeSlider"
            :style="{ '--shorts-volume': `${scrollMiniVolumePercent}%` }"
          >
            <input
              type="range"
              class="shaka-range-element"
              min="0"
              max="100"
              step="any"
              :value="scrollMiniVolumePercent"
              :aria-label="$t('Settings.Channel Settings.Volume')"
              @input.stop="updateScrollMiniVolume"
              @click.stop
            >
          </div>
        </LiveRegion>
      </div>
    </div>
    <div class="shortsTopControlsGroup">
      <button
        v-if="shortsCaptionsAvailable"
        type="button"
        class="shortsTopControl shortsCaptionsControl"
        :class="{ active: shortsCaptionsEnabled }"
        :aria-label="$t('KeyboardShortcutPrompt.Captions')"
        :aria-pressed="String(shortsCaptionsEnabled)"
        @click.stop="toggleShortsCaptions"
      >
        <svg
          class="shortsCaptionsControlIcon"
          viewBox="0 -960 960 960"
          aria-hidden="true"
        >
          <path :d="shortsCaptionsEnabled ? closedCaptionsFilledIcon : closedCaptionsOutlinedIcon" />
        </svg>
        <span
          class="shortsCaptionsControlSlash"
          aria-hidden="true"
        />
      </button>
      <button
        type="button"
        class="shortsTopControl"
        :aria-label="$t('Video.More Options')"
        @click.stop="openShortsOverflowMenu($event)"
      >
        <ft-icon :icon="['fas', 'ellipsis-vertical']" />
      </button>
      <button
        v-if="showShortsFullscreenButton"
        type="button"
        class="shortsTopControl"
        :aria-label="$t('KeyboardShortcutPrompt.Fullscreen')"
        :aria-pressed="String(isFullscreen)"
        @click.stop="toggleShortsFullscreen"
      >
        <ft-icon :icon="['fas', isFullscreen ? 'compress' : 'expand']" />
      </button>
    </div>
  </div>
</template>

<script setup>
import shaka from 'shaka-player'
import LiveRegion from '../opentubex/LiveRegion'
import { CLOSED_CAPTIONS_OUTLINED } from '../player-components/CaptionToggleButton'

const props = defineProps({
  /** @type {import('vue').PropType<import('../opentubex/usePlaybackIntent').PlaybackIntent>} */
  playbackIntent: { type: Object, required: true },
  /** @type {import('vue').PropType<ReturnType<typeof import('../opentubex/usePlayerPresentation').usePlayerPresentation>>} */
  presentation: { type: Object, required: true },
  /** @type {import('vue').PropType<ReturnType<typeof import('../opentubex/useScrollMiniPlayer').useScrollMiniPlayer>>} */
  scrollMiniPlayer: { type: Object, required: true },
  /** @type {import('vue').PropType<import('../opentubex/useShortsControls').ShortsControls>} */
  shortsControls: { type: Object, required: true },
  shortsPlayer: {
    type: Boolean,
    default: false
  },
  shortsPaused: { type: Boolean, required: true },
  playbackEnded: { type: Boolean, required: true },
})

const { togglePlayback } = props.playbackIntent

const { isFullscreen } = props.presentation

const { scrollMiniVolumePercent, updateScrollMiniVolume } = props.scrollMiniPlayer

const {
  toggleShortsMuted,
  shortsMuted,
  shortsCaptionsAvailable,
  shortsCaptionsEnabled,
  toggleShortsCaptions,
  openShortsOverflowMenu,
  showShortsFullscreenButton,
  toggleShortsFullscreen,
} = props.shortsControls

const replayIcon = shaka.ui.Enums.MaterialDesignSVGIcons.REPLAY

const closedCaptionsOutlinedIcon = CLOSED_CAPTIONS_OUTLINED

const closedCaptionsFilledIcon = shaka.ui.Enums.MaterialDesignSVGIcons.CLOSED_CAPTIONS
</script>

<style scoped src="./ShortsTopControls.css" />
