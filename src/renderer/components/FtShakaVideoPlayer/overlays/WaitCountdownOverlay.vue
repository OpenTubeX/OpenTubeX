<!-- Counts down while YouTube makes the player wait. -->
<template>
  <Transition
    name="fade"
    @enter="finishTransition"
    @leave="finishTransition"
  >
    <div
      v-if="showCountdownOverlay"
      ref="countdownOverlay"
      class="countdownOverlay"
      role="status"
      aria-live="polite"
    >
      <div class="countdownProgress">
        <svg
          class="countdownRing"
          viewBox="0 0 92 92"
          aria-hidden="true"
        >
          <circle
            class="countdownRingTrack"
            cx="46"
            cy="46"
            :r="38"
            fill="none"
          />
          <circle
            class="countdownRingProgress"
            cx="46"
            cy="46"
            :r="38"
            fill="none"
            :stroke-dasharray="countdownRingCircumference"
          />
        </svg>
        <!-- The overlay's label announces whole seconds instead. -->
        <span
          class="countdownTime"
          aria-hidden="true"
        >
          <LiveText :text="() => countdownTimeLabel" />
        </span>
      </div>
    </div>
  </Transition>
</template>

<script setup>
import LiveText from '../opentubex/LiveText'
import { finishTransition } from '../../../helpers/animationSpeed'

const props = defineProps({
  /** @type {import('vue').PropType<import('../opentubex/useWaitCountdown').WaitCountdown>} */
  waitCountdown: { type: Object, required: true },
})

const { showCountdownOverlay, countdownRingCircumference, countdownTimeLabel, countdownOverlay } = props.waitCountdown
</script>

<style scoped src="./WaitCountdownOverlay.css" />
