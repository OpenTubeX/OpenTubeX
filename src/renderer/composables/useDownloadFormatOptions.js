import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

/**
 * The codec or format choices of a download's media type.
 * @param {ReturnType<typeof import('../helpers/downloadTemplates').baseDownloadOptions>} options
 */
export function useDownloadFormatOptions(options) {
  const { t } = useI18n()

  // The codec select doubles as the subtitle format select, as neither codec applies to subtitles
  const formatOptionKey = computed(() => {
    if (options.mode === 'subtitles') return 'subtitleFormat'
    return options.mode === 'video' ? 'videoCodec' : 'audioFormat'
  })
  const formatLabel = computed(() => {
    if (options.mode === 'subtitles') return t('Downloads.Subtitle Format')
    return options.mode === 'video' ? t('Downloads.Video Codec') : t('Downloads.Audio Codec')
  })
  const selectedCodec = computed(() => options[formatOptionKey.value])
  const codecNames = computed(() => {
    if (options.mode === 'subtitles') return [t('Downloads.Automatic'), 'SRT', 'VTT', 'ASS', 'LRC']
    return options.mode === 'video'
      ? [t('Downloads.Automatic'), 'H.264', 'H.265 / HEVC', 'VP9', 'AV1']
      : [t('Downloads.Best Available'), 'MP3', 'M4A', 'Opus', 'FLAC']
  })
  const codecValues = computed(() => {
    if (options.mode === 'subtitles') return ['', 'srt', 'vtt', 'ass', 'lrc']
    return options.mode === 'video'
      ? ['', 'h264', 'h265', 'vp9', 'av1']
      : ['', 'mp3', 'm4a', 'opus', 'flac']
  })

  return { formatOptionKey, formatLabel, selectedCodec, codecNames, codecValues }
}
