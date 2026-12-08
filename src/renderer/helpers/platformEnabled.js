import store from '../store/index'
import { isKnownPlatform } from '../../platforms/routes'
import { supportsYtDlp } from './ytDlpCapabilities'

/**
 * Lightweight enabled-platform check that avoids loading the full platform
 * scraper modules during startup.
 * @param {unknown} id
 */
export function isPlatformEnabled(id) {
  if (!supportsYtDlp || !isKnownPlatform(id)) return false
  return !store.getters.getDisabledPlatforms.includes(id)
}
