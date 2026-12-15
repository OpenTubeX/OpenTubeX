import { NON_TRANSFERABLE_SETTINGS } from './settingTraits.js'
import { isSeparateProfileSeenMarksSetting } from './subscriptionSeenMarkSettings.js'

/**
 * The settings that exports and backups include.
 * @param {Record<string, unknown>} settings
 * @returns {Record<string, unknown>}
 */
export function getTransferableSettings(settings) {
  // Separate profiles' seen marks stay on this device like the shared ones.
  // Profiles' own settings are saved under their profile, see `profileSettingsId`.
  const transferable = Object.fromEntries(Object.entries(settings)
    .filter(([key]) => !NON_TRANSFERABLE_SETTINGS.has(key) && !isSeparateProfileSeenMarksSetting(key) &&
      !key.startsWith('profileSettings-')))
  // Saving splits credentials off, but not off a URL that does not parse, such as one with an invalid port.
  if (typeof transferable.defaultInvidiousInstance === 'string') {
    transferable.defaultInvidiousInstance = transferable.defaultInvidiousInstance.trim()
      // URLs ignore tabs and line breaks
      .replaceAll(/[\t\n\r]/g, '')
      .replace(/^([a-z][\w+.-]*:[/\\]*)[^/\\?#]*@/i, '$1')
  }
  return transferable
}
