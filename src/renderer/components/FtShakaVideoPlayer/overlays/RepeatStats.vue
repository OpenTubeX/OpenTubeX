<!-- How often a looping video repeated. -->
<template>
  <section
    v-if="repeatStats.active && !shortsPlayer && !hideRepeatStats && !fullWindowEnabled && !isFullscreen &&
      !scrollMiniPlayerDetached"
    class="repeatStats"
    :class="{ scrollMiniHidden: scrollMiniPlayerActive }"
    :aria-label="$t('Video.Player.Repeat Stats.Repeat Stats')"
  >
    <span class="repeatStatsMode">
      <ft-icon
        :icon="['fas', 'retweet']"
        aria-hidden="true"
      />
      {{ repeatStatsRange ? $t('Video.Player.A-B Repeat.A-B Repeat') : $t('Video.Player.Repeat Stats.Looping') }}
      <bdi v-if="repeatStatsRange">{{ repeatStatsRange }}</bdi>
    </span>
    <dl class="repeatStatsValues">
      <div>
        <dt>{{ $t('Video.Player.Repeat Stats.Repeats', {}, repeatStats.repeats) }}</dt>
        <dd class="repeatStatsCount">
          {{ repeatStats.repeats.toLocaleString($i18n.locale) }}
        </dd>
      </div>
      <div>
        <dt>{{ $t('Video.Player.Repeat Stats.Time Spent') }}</dt>
        <dd class="repeatStatsTime">
          <RepeatStatsTime />
        </dd>
      </div>
    </dl>
  </section>
</template>

<script setup>
const props = defineProps({
  /** @type {import('vue').PropType<ReturnType<typeof import('../opentubex/usePlayerPresentation').usePlayerPresentation>>} */
  presentation: { type: Object, required: true },
  /** @type {import('vue').PropType<ReturnType<typeof import('../opentubex/useScrollMiniPlayer').useScrollMiniPlayer>>} */
  scrollMiniPlayer: { type: Object, required: true },
  /** @type {import('vue').PropType<import('../opentubex/useVideoLoop').VideoLoop>} */
  videoLoop: { type: Object, required: true },
  shortsPlayer: {
    type: Boolean,
    default: false
  },
})

const { fullWindowEnabled, isFullscreen } = props.presentation

const { scrollMiniPlayerDetached, scrollMiniPlayerActive } = props.scrollMiniPlayer

const { repeatStats, hideRepeatStats, repeatStatsRange, RepeatStatsTime } = props.videoLoop
</script>

<style scoped src="./RepeatStats.css" />
