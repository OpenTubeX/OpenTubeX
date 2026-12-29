import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../store/index'
import { getAutoQualityFallback, playbackEngineSupportsAutoQuality } from '../helpers/player/autoQuality'

export const RESOLUTION_VALUES = ['2160', '1440', '1080', '720', '480', '360', '240', '144']

/** The options of the Default Quality select, and the quality in use. */
export function useQualityOptions() {
  const { t } = useI18n()

  // Auto quality is broken with SABR, so it is only offered unless every
  // video's streams use it.
  const autoQualityAvailable = computed(() => (
    playbackEngineSupportsAutoQuality(store.getters.getVideoPlaybackEngine, store.getters.getBuiltInStreams)
  ))

  const resolutionNames = computed(() => [
    t('Settings.Player Settings.Default Quality.4k'),
    t('Settings.Player Settings.Default Quality.1440p'),
    t('Settings.Player Settings.Default Quality.1080p'),
    t('Settings.Player Settings.Default Quality.720p'),
    t('Settings.Player Settings.Default Quality.480p'),
    t('Settings.Player Settings.Default Quality.360p'),
    t('Settings.Player Settings.Default Quality.240p'),
    t('Settings.Player Settings.Default Quality.144p'),
  ])
  const qualityNames = computed(() => autoQualityAvailable.value
    ? [...resolutionNames.value, t('Settings.Player Settings.Default Quality.Auto')]
    : resolutionNames.value)
  const qualityValues = computed(() => autoQualityAvailable.value ? [...RESOLUTION_VALUES, 'auto'] : RESOLUTION_VALUES)

  /** @type {import('vue').ComputedRef<string>} */
  const defaultQuality = computed(() => {
    const value = store.getters.getDefaultQuality
    return value === 'auto' && !autoQualityAvailable.value ? getAutoQualityFallback() : value
  })

  return { resolutionNames, qualityNames, qualityValues, defaultQuality }
}
