<!-- Technical statistics about the stream. -->
<template>
  <!-- Stats update with playback, without rendering the player again. -->
  <LiveRegion>
    <div
      v-if="showStats"
      class="stats"
    >
      <span>{{ $t('Video.Player.Stats.Video ID', { videoId }) }}</span>
      <br>
      <span>{{ $t('Video.Player.Stats.Media Formats', { formats: format }) }}</span>
      <br>
      <span>{{ $t('Video.Player.Stats.Bitrate', { bitrate: stats.bitrate }) }}</span>
      <br>
      <span>{{ $t('Video.Player.Stats.Volume', { volumePercentage: stats.volume }) }}</span>
      <br>
      <template
        v-if="format !== 'legacy'"
      >
        <span>{{ $t('Video.Player.Stats.Bandwidth', { bandwidth: stats.bandwidth }) }}</span>
        <br>
      </template>
      <span>{{ $t('Video.Player.Stats.Buffered', { bufferedPercentage: stats.buffered }) }}</span>
      <br>
      <span
        v-if="format === 'audio'"
      >{{ $t('Video.Player.Stats.CodecAudio', stats.codecs) }}</span>
      <span
        v-else-if="stats.codecs.audioItag && stats.codecs.videoItag"
      >{{ $t('Video.Player.Stats.CodecsVideoAudio', stats.codecs) }}</span>
      <span
        v-else
      >{{ $t('Video.Player.Stats.CodecsVideoAudioNoItags', stats.codecs) }}</span>
      <br>
      <span>{{ $t('Video.Player.Stats.Player Dimensions', playerDimensions) }}</span>
      <br>
      <template
        v-if="format !== 'audio'"
      >
        <span>{{ $t('Video.Player.Stats.Resolution', stats.resolution) }}</span>
        <br>
        <span>{{ $t('Video.Player.Stats.Dropped Frames / Total Frames', stats.frames) }}</span>
      </template>
    </div>
  </LiveRegion>
</template>

<script setup>
import LiveRegion from '../opentubex/LiveRegion'

const props = defineProps({
  /** @type {import('vue').PropType<import('../opentubex/usePlayerStats').PlayerStats>} */
  playerStats: { type: Object, required: true },
  videoId: {
    type: String,
    default: ''
  },
  format: {
    type: String,
    required: true
  },
})

const { showStats, stats, playerDimensions } = props.playerStats
</script>

<style scoped src="./PlayerStatsOverlay.css" />
