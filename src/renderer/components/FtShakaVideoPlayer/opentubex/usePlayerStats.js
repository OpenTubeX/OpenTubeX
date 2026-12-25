import { computed, reactive, ref, watch } from 'vue'

/**
 * The technical statistics that viewers can show over the video.
 * @param {import('./playerContext').PlayerContext & {
 *   videoGeometry: import('./useVideoGeometry').VideoGeometry,
 *   activeLegacyFormat: import('vue').ShallowRef<object | null>,
 * }} options
 */
export function usePlayerStats({ props, video, hasLoaded, getPlayer, videoGeometry, activeLegacyFormat }) {
  const showStats = ref(false)
  const stats = reactive({
    resolution: {
      width: 0,
      height: 0,
      frameRate: 0
    },
    bitrate: '0',
    volume: '100',
    bandwidth: '0',
    buffered: '0',
    frames: {
      totalFrames: 0,
      droppedFrames: 0
    },
    codecs: {
      audioItag: '',
      audioCodec: '',
      videoItag: '',
      videoCodec: ''
    }
  })

  const playerDimensions = computed(() => ({
    width: videoGeometry.playerWidth.value,
    height: videoGeometry.playerHeight.value
  }))

  function gatherInitialStatsValues() {
    /** @type {HTMLVideoElement} */
    const video_ = video.value

    stats.volume = (video_.volume * 100).toFixed(1)

    if (props.format === 'legacy') {
      updateLegacyQualityStats(activeLegacyFormat.value)
    }

    if (!hasLoaded.value) {
      getPlayer().addEventListener('loaded', () => {
        if (showStats.value) {
          if (props.format !== 'legacy') {
            updateQualityStats({
              newTrack: getPlayer().getVariantTracks().find(track => track.active)
            })
          }

          updateStats()
        }
      }, {
        once: true
      })

      return
    }

    if (props.format !== 'legacy') {
      updateQualityStats({
        newTrack: getPlayer().getVariantTracks().find(track => track.active)
      })
    }

    updateStats()
  }

  /**
   * @param {{
   *   type: ('adaptation'|'variantchanged'),
   *   newTrack: shaka.extern.Track,
   *   oldTrack: shaka.extern.Track
   * }} track
   */
  function updateQualityStats({ newTrack }) {
    if (!showStats.value || props.format === 'legacy') {
      return
    }

    // Files that play without a manifest, such as downloaded audio, can have no track
    if (!newTrack) {
      stats.bitrate = '0'
      stats.codecs = { audioItag: '', audioCodec: '', videoItag: '', videoCodec: '' }
      return
    }

    stats.bitrate = (newTrack.bandwidth / 1000).toFixed(2)

    // Combined audio and video HLS streams
    if (newTrack.videoCodec?.includes(',')) {
      stats.codecs.audioItag = ''
      stats.codecs.videoItag = ''

      const [audioCodec, videoCodec] = newTrack.videoCodec.split(',')

      stats.codecs.audioCodec = audioCodec
      stats.codecs.videoCodec = videoCodec

      stats.resolution.frameRate = newTrack.frameRate
      stats.resolution.width = newTrack.width
      stats.resolution.height = newTrack.height
    } else {
      stats.codecs.audioItag = newTrack.originalAudioId?.split('-', 1)[0] ?? ''
      stats.codecs.audioCodec = newTrack.audioCodec

      if (props.format === 'dash') {
        stats.resolution.frameRate = newTrack.frameRate

        stats.codecs.videoItag = newTrack.originalVideoId?.split('-', 1)[0] ?? ''
        stats.codecs.videoCodec = newTrack.videoCodec

        stats.resolution.width = newTrack.width
        stats.resolution.height = newTrack.height
      }
    }
  }

  function updateLegacyQualityStats(newFormat) {
    if (!showStats.value || props.format !== 'legacy') {
      return
    }

    const { fps, bitrate, mimeType, itag, width, height } = newFormat

    const codecsMatch = mimeType.match(/codecs="(?<videoCodec>.+), ?(?<audioCodec>.+)"/)

    stats.codecs.audioItag = itag
    stats.codecs.audioCodec = codecsMatch?.groups?.audioCodec ?? ''

    stats.codecs.videoItag = itag
    stats.codecs.videoCodec = codecsMatch?.groups?.videoCodec ?? ''

    stats.resolution.frameRate = fps

    stats.bitrate = (bitrate / 1000).toFixed(2)

    stats.resolution.width = width
    stats.resolution.height = height
  }

  function updateStats() {
    const playerStats = getPlayer().getStats()

    if (props.format !== 'audio') {
      stats.frames = {
        droppedFrames: playerStats.droppedFrames,
        totalFrames: playerStats.decodedFrames
      }
    }

    if (props.format !== 'legacy') {
      // estimated bandwidth is NaN for legacy, as none of the requests go through shaka,
      // so it has no way to estimate the bandwidth. The same goes for files without a manifest.
      stats.bandwidth = ((playerStats.estimatedBandwidth || 0) / 1000).toFixed(2)
    }

    let bufferedSeconds = 0

    const buffered = getPlayer().getBufferedInfo().total

    for (const { start, end } of buffered) {
      bufferedSeconds += end - start
    }

    const seekRange = getPlayer().seekRange()
    const duration = seekRange.end - seekRange.start

    stats.buffered = ((bufferedSeconds / duration) * 100).toFixed(2)
  }

  watch(showStats, (newValue) => {
    if (newValue) {
      // for abr changes/auto quality
      getPlayer().addEventListener('adaptation', updateQualityStats)

      // for manual changes e.g. in quality selector
      getPlayer().addEventListener('variantchanged', updateQualityStats)
    } else {
      // for abr changes/auto quality
      getPlayer().removeEventListener('adaptation', updateQualityStats)

      // for manual changes e.g. in quality selector
      getPlayer().removeEventListener('variantchanged', updateQualityStats)
    }
  })

  watch(activeLegacyFormat, updateLegacyQualityStats)

  return { showStats, stats, playerDimensions, gatherInitialStatsValues, updateStats }
}

/** @typedef {ReturnType<typeof usePlayerStats>} PlayerStats */
