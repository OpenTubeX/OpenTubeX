<!-- The artwork, title and visualizer that music and audio-only playback show instead of the video. -->
<template>
  <div
    v-if="audioPlayerMode"
    class="musicAudioSurface"
    aria-hidden="true"
  >
    <FtRetryImage
      v-if="thumbnail"
      class="musicAudioBackdrop"
      :src="thumbnail"
      alt=""
      @load="showMusicImage"
      @error="hideBrokenMusicImage"
    />
    <div class="musicAudioShade" />
    <canvas
      v-show="musicVisualizerEnabled && !scrollMiniPlayerActive"
      ref="musicVisualizerCanvas"
      class="musicVisualizerCanvas"
    />
    <div class="musicAudioContent">
      <FtRetryImage
        v-if="thumbnail"
        class="musicAudioArtwork"
        :src="thumbnail"
        alt=""
        @load="showMusicImage"
        @error="hideBrokenMusicImage"
      />
      <div
        v-if="title || artist || channelThumbnail"
        class="musicAudioMetadata"
      >
        <div
          v-if="title"
          class="musicAudioTitle"
        >
          {{ title }}
        </div>
        <div
          v-if="artist || channelThumbnail"
          class="musicAudioCreator"
        >
          <FtRetryImage
            v-if="channelThumbnail"
            :fallback-icon="['fas', 'circle-user']"
            class="musicAudioAvatar"
            :src="channelThumbnail"
            alt=""
            @load="showMusicImage"
            @error="hideBrokenMusicImage"
          />
          <span
            v-if="artist"
            class="musicAudioArtist"
            dir="auto"
          >{{ artist }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import FtRetryImage from '../../FtRetryImage.vue'
import { hideBrokenMusicImage, showMusicImage } from '../opentubex/useMusicAudio'

const props = defineProps({
  /** @type {import('vue').PropType<import('../opentubex/useAmbientBackdrop').AmbientBackdrop>} */
  ambientBackdrop: { type: Object, required: true },
  /** @type {import('vue').PropType<import('../opentubex/useMusicAudio').MusicAudio>} */
  musicAudio: { type: Object, required: true },
  /** @type {import('vue').PropType<ReturnType<typeof import('../opentubex/useScrollMiniPlayer').useScrollMiniPlayer>>} */
  scrollMiniPlayer: { type: Object, required: true },
  thumbnail: {
    type: String,
    default: ''
  },
  title: {
    type: String,
    default: ''
  },
  artist: {
    type: String,
    default: ''
  },
  channelThumbnail: {
    type: String,
    default: ''
  },
})

const { musicVisualizerCanvas } = props.ambientBackdrop

const { audioPlayerMode, musicVisualizerEnabled } = props.musicAudio

const { scrollMiniPlayerActive } = props.scrollMiniPlayer
</script>

<style scoped src="./MusicAudioSurface.css" />
