<!-- Confirms a changed value, such as the volume, in the middle of the video. -->
<template>
  <!-- Drags, pinches and wheel steps update the OSD without rendering the player again. -->
  <LiveRegion>
    <Transition
      name="valueChangePopup"
      @enter="finishTransition"
      @leave="finishTransition"
    >
      <div
        v-if="!mobileSeekPreviewActive && (videoZoomPinching || showTemporaryPlaybackRateIndicator || showValueChangePopup)"
        class="valueChangePopup"
        :class="{
          'invert-content-order': valueChangeOsd.invertContentOrder,
          hasValueChangeLevel: valueChangeOsd.level !== null
        }"
      >
        <span
          v-if="valueChangeOsd.icons.length > 0"
          :key="valueChangeIconsKey"
          class="valueChangeIcons"
        >
          <template
            v-for="icon in valueChangeOsd.icons"
            :key="typeof icon === 'string' ? icon : icon.path"
          >
            <svg
              v-if="typeof icon === 'object'"
              class="valueChangeCustomIcon"
              :viewBox="icon.viewBox"
              aria-hidden="true"
              focusable="false"
            >
              <path :d="icon.path" />
            </svg>
            <ft-icon
              v-else
              :icon="['fas', icon]"
            />
          </template>
        </span>
        <span
          v-if="valueChangeOsd.level !== null"
          class="valueChangeLevel"
          :style="{ '--value-change-level': valueChangeOsd.level }"
          aria-hidden="true"
        >
          <span class="valueChangeLevelActive" />
          <span class="valueChangeLevelTrack" />
        </span>
        <span class="valueChangeText">{{ valueChangeOsd.text }}</span>
      </div>
    </Transition>
  </LiveRegion>
</template>

<script setup>
import { computed } from 'vue'
import LiveRegion from '../opentubex/LiveRegion'
import { finishTransition } from '../../../helpers/animationSpeed'

const props = defineProps({
  /** @type {import('vue').PropType<import('../opentubex/useMobileGestures').MobileGestures>} */
  gestures: { type: Object, required: true },
  /** @type {import('vue').PropType<import('../opentubex/usePlayerPlaybackRate').PlayerPlaybackRate>} */
  playbackSpeed: { type: Object, required: true },
  /** @type {import('vue').PropType<import('../opentubex/useValueChangePopup').ValueChangePopup>} */
  valueChangePopup: { type: Object, required: true },
  /** @type {import('vue').PropType<ReturnType<typeof import('../opentubex/useVideoZoom').useVideoZoom>>} */
  videoZoomGestures: { type: Object, required: true },
})

const { mobileSeekPreviewActive } = props.gestures

const { showTemporaryPlaybackRateIndicator, temporaryPlaybackRateIndicatorMessage } = props.playbackSpeed

const {
  showValueChangePopup,
  valueChangeMessage,
  valueChangeIcons,
  invertValueChangeContentOrder,
  valueChangeLevel,
} = props.valueChangePopup

const { videoZoomPinching, videoZoomPinchText } = props.videoZoomGestures

// Gestures with live feedback take over the OSD while they run.
const valueChangeOsd = computed(() => {
  if (videoZoomPinching.value) {
    return { icons: ['magnifying-glass'], text: videoZoomPinchText.value, level: null, invertContentOrder: false }
  }
  if (showTemporaryPlaybackRateIndicator.value) {
    return { icons: ['forward'], text: temporaryPlaybackRateIndicatorMessage.value, level: null, invertContentOrder: true }
  }
  return {
    icons: valueChangeIcons.value,
    text: valueChangeMessage.value,
    level: valueChangeLevel.value,
    invertContentOrder: invertValueChangeContentOrder.value,
  }
})

// Pop the badge when its icon changes, not on every value of a drag or pinch.
const valueChangeIconsKey = computed(() => {
  return valueChangeOsd.value.icons.map(icon => typeof icon === 'string' ? icon : icon.path).join(' ')
})
</script>

<style scoped src="./ValueChangePopup.css" />
