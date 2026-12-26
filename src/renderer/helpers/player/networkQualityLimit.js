import { ref } from 'vue'

/**
 * Whether the active network is metered, like mobile data or a hotspot.
 * Only Android reports it, see `observeAndroidNetworkState`.
 */
export const networkMetered = ref(false)

/**
 * Whether the active network is roaming. Only Android reports it.
 */
export const networkRoaming = ref(false)

/**
 * Whether upcoming videos and RSS episodes wait with their preloads until the
 * network is no longer metered. Computed properties that read it preload again
 * once it is.
 * @param {{ getPausePreloadingOnMeteredNetworks: boolean }} getters the store's
 */
export function arePreloadsPausedByNetwork(getters) {
  return getters.getPausePreloadingOnMeteredNetworks === true && networkMetered.value
}

/**
 * Counts how often the network became metered or started roaming, so that state saved
 * during one limited connection doesn't carry over to a later one.
 */
let limitedConnection = 0

/**
 * @param {{ metered: boolean, roaming: boolean }} state
 */
export function setNetworkState({ metered, roaming }) {
  if ((metered && !networkMetered.value) || (roaming && !networkRoaming.value)) limitedConnection++
  networkMetered.value = metered
  networkRoaming.value = roaming
}

/**
 * @returns {number}
 */
export function getLimitedConnection() {
  return limitedConnection
}

/**
 * The lowest quality limit that applies to the active network: the
 * `meteredNetworkQualityLimit` setting while it is metered, and the
 * `roamingQualityLimit` setting while it is roaming.
 * Roaming networks aren't always metered, so each limit applies on its own.
 * @param {string} meteredLimit a resolution, or `none`
 * @param {string} roamingLimit a resolution, or `none`
 * @returns {string} a resolution, or `none` to never lower the quality
 */
export function getNetworkQualityLimit(meteredLimit, roamingLimit) {
  const limits = [
    networkMetered.value ? meteredLimit : 'none',
    networkRoaming.value ? roamingLimit : 'none'
  ].filter(limit => limit !== 'none')

  if (limits.length === 0) {
    return 'none'
  }

  return `${Math.min(...limits.map(limit => Number.parseInt(limit)))}`
}

/**
 * Lowers a quality to the network quality limit.
 * The player applies it again whenever the network changes, but leaves a quality that the
 * user picked on a limited network alone.
 * Auto stays adaptive, `getAutoQualityMaxPixels` limits it instead.
 * @param {string} quality a resolution or `auto`
 * @param {string} limit a resolution, or `none` to never lower the quality
 * @returns {string}
 */
export function limitQuality(quality, limit) {
  if (limit === 'none' || quality === 'auto') {
    return quality
  }

  return Number.parseInt(quality) <= Number.parseInt(limit) ? quality : limit
}

/**
 * The most pixels that auto quality may pick within the network quality limit. Counting pixels
 * of the limit's 16:9 resolution matches how qualities are labelled for portrait and ultrawide videos.
 * @param {string} limit a resolution, or `none` to never lower the quality
 * @returns {number}
 */
export function getAutoQualityMaxPixels(limit) {
  if (limit === 'none') {
    return Infinity
  }

  const height = Number.parseInt(limit)
  // Round the width up to an even number, e.g. 854 for 480p
  return Math.ceil(height * 8 / 9) * 2 * height
}
