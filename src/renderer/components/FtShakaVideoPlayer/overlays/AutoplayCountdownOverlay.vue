<!-- The next video, with a countdown until it starts. -->
<template>
  <Transition
    name="fade"
    @enter="finishTransition"
    @leave="finishTransition"
  >
    <div
      v-if="autoplayCountdown"
      v-overlay-scrollbars
      class="autoplayCountdownOverlay shaka-no-propagation"
      role="dialog"
      :aria-label="$t('Up Next')"
      @click.stop
      @dblclick.stop
      @pointerdown.stop
    >
      <div
        class="autoplayCountdownCard"
        :class="{
          compact: compactAutoplayLayout,
          tiny: tinyAutoplayLayout
        }"
      >
        <p
          class="autoplayCountdownHeading"
          aria-live="polite"
        >
          <LiveText :text="() => $t('Video.Player.Up next in {seconds}', { seconds: autoplayCountdownSeconds })" />
        </p>
        <div class="autoplayThumbnailWrapper durationHoverArea">
          <FtRetryImage
            class="autoplayThumbnail"
            :src="autoplayThumbnail"
            alt=""
          />
          <span
            v-if="autoplayNextVideo?.lengthSeconds > 0"
            class="autoplayDuration"
          >
            <FtVideoDuration
              :seconds="autoplayNextVideo.lengthSeconds"
              :seconds-at-speed="getSecondsAtStartingSpeed(autoplayNextVideo)"
            />
          </span>
        </div>
        <div
          class="autoplayTitle"
          dir="auto"
        >
          {{ autoplayNextVideo?.title }}
        </div>
        <div
          v-if="autoplayNextVideo?.author"
          class="autoplayAuthor"
          dir="auto"
        >
          {{ autoplayNextVideo.author }}
        </div>
        <div class="autoplayActions">
          <button
            type="button"
            class="autoplayButton autoplayCancel"
            @click="cancelAutoplayCountdown"
          >
            <ft-icon :icon="['fas', 'xmark']" />
            {{ $t('Cancel') }}
          </button>
          <button
            type="button"
            class="autoplayButton autoplayPlayNow"
            @click="playAutoplayVideoNow"
          >
            <ft-icon :icon="['fas', 'play']" />
            {{ $t('Video.Player.Play now') }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<script setup>
import FtRetryImage from '../../FtRetryImage.vue'
import FtVideoDuration from '../../FtVideoDuration/FtVideoDuration.vue'
import LiveText from '../opentubex/LiveText'
import { finishTransition } from '../../../helpers/animationSpeed'
import { useStartingSpeed } from '../../../composables/useStartingSpeed'

const props = defineProps({
  /** @type {import('vue').PropType<import('../opentubex/useAutoplayCountdown').AutoplayCountdown>} */
  nextVideoCountdown: { type: Object, required: true },
  /** @type {import('vue').PropType<import('../opentubex/useVideoGeometry').VideoGeometry>} */
  videoGeometry: { type: Object, required: true },
  autoplayCountdown: {
    type: Object,
    default: null
  },
})

const {
  autoplayCountdownSeconds,
  autoplayThumbnail,
  autoplayNextVideo,
  cancelAutoplayCountdown,
  playAutoplayVideoNow,
} = props.nextVideoCountdown

const { compactAutoplayLayout, tinyAutoplayLayout } = props.videoGeometry
const { getSecondsAtStartingSpeed } = useStartingSpeed(() => props.autoplayCountdown?.playlist)
</script>

<style scoped src="./AutoplayCountdownOverlay.css" />
