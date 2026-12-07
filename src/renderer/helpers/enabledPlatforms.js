import { computed } from 'vue'

import store from '../store/index'
import { findPlatformChannel, PLATFORMS } from '../../platforms/index'
import { supportsYtDlp } from './ytDlpCapabilities'

/**
 * The platforms besides YouTube that the user uses, in the usual order. Their
 * media plays through yt-dlp, so builds without it have none.
 * @type {import('vue').ComputedRef<import('../../platforms/types.js').Platform[]>}
 */
export const enabledPlatforms = computed(() => {
  if (!supportsYtDlp) return []
  const disabled = store.getters.getDisabledPlatforms
  return PLATFORMS.filter(platform => !disabled.includes(platform.id))
})

/**
 * Saves which platforms the user uses, as the ones left out, so platforms
 * added later start out used.
 * @param {string[]} ids
 */
export function setEnabledPlatforms(ids) {
  return store.dispatch('updateDisabledPlatforms', PLATFORMS.map(platform => platform.id).filter(id => !ids.includes(id)))
}

/**
 * @param {unknown} id
 */
export function isPlatformEnabled(id) {
  return enabledPlatforms.value.some(platform => platform.id === id)
}

/**
 * Like `findPlatformChannel`, but only for the platforms the user uses, so
 * links to channels on the others don't open their in-app page.
 * @param {unknown} url
 * @param {{ anyHost?: boolean }} [options]
 */
export function findEnabledPlatformChannel(url, options) {
  const channel = findPlatformChannel(url, options)
  return channel && isPlatformEnabled(channel.platform) ? channel : null
}
