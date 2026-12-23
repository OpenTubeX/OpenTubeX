<!-- The controls of the floating mini player. -->
<template>
  <!-- Tracks where mouse double-clicks start; the controls inside handle the keyboard. -->
  <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events -->
  <div
    v-if="scrollMiniPlayerActive"
    class="scrollMiniPlayerControls"
    data-focus-group
    @click.capture="trackScrollMiniClick"
    @dblclick="handleScrollMiniDoubleClick"
  >
    <button
      type="button"
      class="scrollMiniPointerLayer"
      :aria-label="scrollMiniPlayerStashed ? $t('Video.Player.Scroll Mini Player.Back to Top') : undefined"
      :tabindex="scrollMiniPlayerStashed ? 0 : -1"
      @pointerdown.stop.prevent="revealScrollMiniPlayerControls"
      @click.stop.prevent="revealScrollMiniPlayerControls"
      @keydown.enter.space.stop.prevent="revealScrollMiniPlayerControls"
      @pointermove="handleScrollMiniControlsPointerMove"
      @wheel.passive="suppressScrollMiniPlayPausePointerReveal"
    />
    <button
      v-if="!scrollMiniPlayerStashed"
      type="button"
      :tabindex="scrollMiniPlayerDetached ? 0 : -1"
      class="scrollMiniScrollTop"
      :class="{ 'scrollMiniScrollTop-detached': scrollMiniPlayerDetached, isHidden: !scrollMiniPlayPauseVisible }"
      :title="scrollMiniPlayerDetached
        ? $t('Video.Player.Scroll Mini Player.Return to Video Tab')
        : $t('Video.Player.Scroll Mini Player.Back to Top')"
      @click.stop.prevent="scrollMiniScrollToTop"
      @mouseenter="handleScrollMiniPlayPauseMouseEnter"
      @focusin="handleScrollMiniPlayPauseMouseEnter"
      @mousedown.stop.prevent
    >
      <ft-icon
        :icon="scrollMiniPlayerDetached
          ? ['fac', 'back-to-tab']
          : ['fas', 'angle-up']"
      />
    </button>
    <button
      v-if="scrollMiniPlayerDetached && !scrollMiniPlayerStashed"
      type="button"
      class="scrollMiniDismiss"
      :class="{ isHidden: !scrollMiniPlayPauseVisible }"
      :title="$t('Video.Player.Scroll Mini Player.Hide')"
      :aria-label="$t('Video.Player.Scroll Mini Player.Hide')"
      @click.stop.prevent="dismissCrossTabMiniPlayer"
      @mouseenter="handleScrollMiniPlayPauseMouseEnter"
      @focusin="handleScrollMiniPlayPauseMouseEnter"
      @mousedown.stop.prevent
    >
      <ft-icon :icon="['fas', 'xmark']" />
    </button>
    <span
      v-if="!scrollMiniPlayerStashed && floatingMiniPlayerControls.includes('title')"
      class="scrollMiniTitle"
      :class="{ isHidden: !scrollMiniPlayPauseVisible }"
      dir="auto"
    >{{ title }}</span>
    <div
      v-if="!scrollMiniPlayerStashed"
      class="scrollMiniButtonRow"
    >
      <!-- Play/pause stays centered, with the buttons before and after it beside it. -->
      <div
        v-for="group in floatingMiniPlayerButtonGroups"
        :key="group.id"
        class="scrollMiniButtons"
        :class="`scrollMiniButtons-${group.id}`"
      >
        <div
          v-if="group.id === 'start' && floatingMiniPlayerControls.includes('volume')"
          class="scrollMiniVolumeSlot"
        >
          <!-- The volume updates without rendering the player again. -->
          <LiveRegion>
            <div
              class="scrollMiniVolume"
              :class="{ isExpanded: scrollMiniVolumeExpanded, isHidden: !scrollMiniPlayPauseVisible }"
              @mouseenter="handleScrollMiniVolumeMouseEnter"
              @mouseleave="handleScrollMiniVolumeMouseLeave"
              @focusin="handleScrollMiniVolumeMouseEnter"
              @focusout="handleScrollMiniVolumeMouseLeave"
            >
              <button
                type="button"
                :tabindex="scrollMiniPlayerDetached ? 0 : -1"
                class="scrollMiniVolumeIcon"
                :title="$t('KeyboardShortcutPrompt.Mute')"
                :aria-label="$t('KeyboardShortcutPrompt.Mute')"
                :aria-pressed="scrollMiniVolume === 0 ? 'true' : 'false'"
                @click.stop.prevent="isScrollMiniVideoDoubleClick($event) || toggleScrollMiniMuted()"
                @pointerdown.stop
                @mousedown.stop.prevent
              >
                <ft-icon
                  :icon="scrollMiniVolumeIcon"
                  aria-hidden="true"
                />
              </button>
              <div
                :ref="setScrollMiniVolumeTrack"
                class="shaka-range-container scrollMiniVolumeTrack"
              >
                <input
                  type="range"
                  :tabindex="scrollMiniPlayerDetached ? 0 : -1"
                  class="shaka-range-element scrollMiniVolumeBar"
                  min="0"
                  max="100"
                  step="any"
                  :value="scrollMiniVolumePercent"
                  :aria-label="$t('Settings.Channel Settings.Volume')"
                  @input.stop="updateScrollMiniVolume"
                  @pointerdown.stop="handleScrollMiniVolumePointerDown"
                >
              </div>
            </div>
          </LiveRegion>
        </div>
        <template
          v-for="control in group.controls"
          :key="control"
        >
          <button
            v-if="control === 'playPause'"
            type="button"
            :tabindex="scrollMiniPlayerDetached ? 0 : -1"
            class="scrollMiniPlayPause"
            :class="{ isHidden: !scrollMiniPlayPauseVisible, isPaused: scrollMiniIsPaused || playbackEnded }"
            :title="playbackEnded ? replayLabel : scrollMiniIsPaused ? $t('Video.Player.Scroll Mini Player.Play') : $t('Video.Player.Scroll Mini Player.Pause')"
            @click.stop.prevent="scrollMiniTogglePlayPause"
            @mouseenter="handleScrollMiniPlayPauseMouseEnter"
            @focusin="handleScrollMiniPlayPauseMouseEnter"
            @pointerdown.stop
            @mousedown.stop.prevent
          >
            <ft-icon
              :icon="['fas', playbackEnded ? 'replay' : scrollMiniIsPaused ? 'play' : 'pause']"
              aria-hidden="true"
            />
          </button>
          <button
            v-else
            type="button"
            :tabindex="scrollMiniPlayerDetached ? 0 : -1"
            class="scrollMiniSkip"
            :class="[`scrollMiniSkip-${control}`, { isHidden: !scrollMiniPlayPauseVisible }]"
            :disabled="MINI_PLAYER_SEEK_BUTTONS.has(control) && mobileMiniBarSeekDisabled"
            :title="getMiniPlayerButtonLabel(control)"
            :aria-label="getMiniPlayerButtonLabel(control)"
            @click.stop.prevent="isScrollMiniVideoDoubleClick($event) || runMiniPlayerButton(control)"
            @mouseenter="handleScrollMiniPlayPauseMouseEnter"
            @focusin="handleScrollMiniPlayPauseMouseEnter"
            @pointerdown.stop
            @mousedown.stop.prevent
          >
            <ft-icon
              :icon="MINI_PLAYER_BUTTONS[control].icon"
              aria-hidden="true"
            />
          </button>
        </template>
      </div>
    </div>
    <div
      v-if="!scrollMiniPlayerStashed && !mobileMiniBar"
      class="scrollMiniProgress"
    >
      <div
        ref="scrollMiniProgressFill"
        class="scrollMiniProgressFill"
        aria-hidden="true"
      />
      <input
        ref="scrollMiniSeekInput"
        class="scrollMiniSeek"
        :class="{ scrollMiniSeeking: mobileMiniBarSeeking }"
        type="range"
        min="0"
        max="100"
        step="0.1"
        :tabindex="scrollMiniPlayerDetached ? 0 : -1"
        :disabled="mobileMiniBarSeekDisabled"
        :aria-label="mobileMiniBarSeekLabel"
        @input="handleMobileMiniBarSeekInput"
        @pointerdown.stop="startMobileMiniBarSeek"
        @pointerup="mobileMiniBarSeeking = false"
        @pointercancel="mobileMiniBarSeeking = false"
        @lostpointercapture="mobileMiniBarSeeking = false"
        @blur="mobileMiniBarSeeking = false"
        @keydown.left.right.up.down.home.end.page-up.page-down.stop
        @click.stop
      >
    </div>
    <div
      v-if="!scrollMiniPlayerStashed"
      class="scrollMiniDragHandle"
      :class="{
        isHidden: !scrollMiniPlayPauseVisible,
        'scrollMiniDragHandle-onLightBg': scrollMiniDragHandleOnLightBg
      }"
      :title="$t('Video.Player.Scroll Mini Player.Drag Handle')"
      @pointerdown.stop="handleScrollMiniDragPointerDown"
      @mousedown.stop.prevent
    />
    <div
      v-if="!scrollMiniPlayerStashed"
      class="scrollMiniResizeHandle"
      :class="[
        `scrollMiniResizeHandle-${scrollMiniResizeCorner}`,
        {
          isHidden: !scrollMiniPlayPauseVisible,
          'scrollMiniResizeHandle-onLightBg': scrollMiniResizeHandleOnLightBg
        }
      ]"
      @pointerdown.stop="handleScrollMiniResizePointerDown"
      @mousedown.stop.prevent
    />
  </div>
</template>

<script setup>
import LiveRegion from '../opentubex/LiveRegion'
import { MINI_PLAYER_BUTTONS, MINI_PLAYER_SEEK_BUTTONS } from '../opentubex/useMiniPlayerButtons'

const props = defineProps({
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
  playbackEnded: { type: Boolean, required: true },
})

const {
  floatingMiniPlayerControls,
  floatingMiniPlayerButtonGroups,
  setScrollMiniVolumeTrack,
  mobileMiniBarSeekDisabled,
  getMiniPlayerButtonLabel,
  runMiniPlayerButton,
  mobileMiniBarSeeking,
  handleMobileMiniBarSeekInput,
  startMobileMiniBarSeek,
  scrollMiniProgressFill,
  scrollMiniSeekInput,
} = props.miniPlayerButtons

const { replayLabel, mobileMiniBarSeekLabel } = props.playerLocale

const {
  scrollMiniPlayerActive,
  trackScrollMiniClick,
  handleScrollMiniDoubleClick,
  scrollMiniPlayerStashed,
  revealScrollMiniPlayerControls,
  handleScrollMiniControlsPointerMove,
  suppressScrollMiniPlayPausePointerReveal,
  scrollMiniPlayerDetached,
  scrollMiniPlayPauseVisible,
  scrollMiniScrollToTop,
  handleScrollMiniPlayPauseMouseEnter,
  dismissCrossTabMiniPlayer,
  scrollMiniVolumeExpanded,
  handleScrollMiniVolumeMouseEnter,
  handleScrollMiniVolumeMouseLeave,
  scrollMiniVolume,
  isScrollMiniVideoDoubleClick,
  toggleScrollMiniMuted,
  scrollMiniVolumeIcon,
  scrollMiniVolumePercent,
  updateScrollMiniVolume,
  handleScrollMiniVolumePointerDown,
  scrollMiniIsPaused,
  scrollMiniTogglePlayPause,
  mobileMiniBar,
  scrollMiniDragHandleOnLightBg,
  handleScrollMiniDragPointerDown,
  scrollMiniResizeCorner,
  scrollMiniResizeHandleOnLightBg,
  handleScrollMiniResizePointerDown,
} = props.scrollMiniPlayer
</script>

<style scoped src="./FloatingMiniPlayerControls.css" />

<style>
/* Unscoped: pseudo-elements on range inputs do not work reliably with Vue scoped CSS. */
.ftVideoPlayer.scrollMiniPlayer .scrollMiniVolumeBar {
  appearance: none;
  background: transparent;
  cursor: pointer;
}

.ftVideoPlayer.scrollMiniPlayer .scrollMiniVolumeBar::-webkit-slider-runnable-track {
  inline-size: 100%;
  block-size: 4px;
  background: transparent;
  border: 0;
  color: transparent;
  cursor: pointer;
}

.ftVideoPlayer.scrollMiniPlayer .scrollMiniVolumeBar::-webkit-slider-thumb {
  appearance: none;
  border: 0;
  border-radius: 50%;
  inline-size: 12px;
  block-size: 12px;
  background: #fff;
  margin-block-start: -4px;
  cursor: pointer;
}

.ftVideoPlayer.scrollMiniPlayer .scrollMiniVolumeBar::-moz-range-track {
  inline-size: 100%;
  block-size: 4px;
  background: transparent;
  border: 0;
  color: transparent;
  cursor: pointer;
}

.ftVideoPlayer.scrollMiniPlayer .scrollMiniVolumeBar::-moz-range-thumb {
  appearance: none;
  border: 0;
  border-radius: 50%;
  inline-size: 12px;
  block-size: 12px;
  background: #fff;
  cursor: pointer;
}
</style>
