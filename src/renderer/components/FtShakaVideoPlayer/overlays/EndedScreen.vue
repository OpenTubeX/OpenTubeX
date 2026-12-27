<!-- Recommendations that replace the video once it has ended. -->
<template>
  <div
    v-if="endedScreenVisible"
    ref="endedScreenElement"
    class="endedScreen"
    :style="endedScreenInsets && {
      '--ended-screen-top': `${endedScreenInsets.top}px`,
      '--ended-screen-bottom': `${endedScreenInsets.bottom}px`
    }"
  >
    <div
      class="endedScreenLayout shaka-no-propagation"
      @click.stop
      @dblclick.stop
      @pointerdown.stop
    >
      <!-- Phones only: there the replay button replaces the center buttons. -->
      <div class="endedScreenHeader">
        <span
          class="endedScreenHeading"
          aria-hidden="true"
        >
          {{ $t('Up Next') }}
        </span>
        <button
          type="button"
          class="endedReplayButton"
          @click="replayEndedVideo"
        >
          <ft-icon
            :icon="['fas', 'replay']"
            aria-hidden="true"
          />
          {{ replayLabel }}
        </button>
      </div>
      <nav
        class="endedRecommendations"
        :aria-label="$t('Up Next')"
      >
        <router-link
          v-for="recommendation in endedRecommendations"
          :key="recommendation.videoId"
          class="endedRecommendation"
          :to="{ path: `/watch/${recommendation.videoId}`, query: recommendation.isMusic === true ? { musicVideo: 'true' } : undefined }"
          :title="recommendation.title"
          :data-tab-title="recommendation.title"
          :aria-label="recommendation.title"
          @click="handleDocumentClick"
        >
          <span
            class="endedRecommendationThumbnail"
            @pointerenter="hoverPlayback.start($event, recommendation)"
            @pointerleave="hoverPlayback.stop"
          >
            <FtRetryImage
              :class="{ blur: blurThumbnails }"
              :src="recommendation.thumbnail"
              alt=""
            />
            <span
              v-if="recommendation.lengthSeconds > 0"
              class="endedRecommendationDuration"
            >
              <FtVideoDuration
                :seconds="recommendation.lengthSeconds"
                :seconds-at-speed="getSecondsAtStartingSpeed(recommendation)"
              />
            </span>
          </span>
          <span
            class="endedRecommendationTitle"
            dir="auto"
          >
            <span class="endedRecommendationTitleText">{{ recommendation.title }}</span>
          </span>
          <span
            v-if="recommendation.author"
            class="endedRecommendationAuthor"
            dir="auto"
          >
            {{ recommendation.author }}
          </span>
        </router-link>
      </nav>
    </div>
  </div>
</template>

<script setup>
import { inject } from 'vue'
import FtRetryImage from '../../FtRetryImage.vue'
import FtVideoDuration from '../../FtVideoDuration/FtVideoDuration.vue'
import { useStartingSpeed } from '../../../composables/useStartingSpeed'

const props = defineProps({
  /** @type {import('vue').PropType<import('../opentubex/useEndedScreen').EndedScreen>} */
  endedScreen: { type: Object, required: true },
  /** @type {import('vue').PropType<import('../opentubex/usePlayerLocale').PlayerLocale>} */
  playerLocale: { type: Object, required: true },
})

const {
  endedRecommendations,
  endedScreenVisible,
  endedScreenInsets,
  replayEndedVideo,
  hoverPlayback,
  blurThumbnails,
  endedScreenElement,
} = props.endedScreen

const { replayLabel } = props.playerLocale
const { getSecondsAtStartingSpeed } = useStartingSpeed()

const handleDocumentClick = inject('handleDocumentClick')
</script>

<style scoped src="./EndedScreen.css" />
