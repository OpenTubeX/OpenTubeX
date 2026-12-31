// @ts-check
import { canPassBrowserCheck, passBrowserCheck, platformErrorAppearance } from '../../renderer/helpers/platformFetch'
import { getPlatformName } from '../../platforms/routes.js'
import { iconName } from '../format/icons.js'
import { t } from '../format/text.js'

/**
 * How a failed request of another platform shows, and what its button does.
 * @param {string} platform
 * @param {unknown} error
 * @param {string} [message]
 */
export function platformError(platform, error, message = t('Platforms.Load Error', { platform: getPlatformName(platform) ?? platform })) {
  const canVerify = canPassBrowserCheck(error)
  const { tone, icon } = platformErrorAppearance(error)
  return {
    message: canVerify ? t('Platforms.Browser Check', { platform: getPlatformName(platform) ?? platform }) : message,
    icon: iconName(icon),
    neutral: tone === 'neutral',
    canVerify,
    action: canVerify ? t('Platforms.Verify') : t("User Playlists.SinglePlaylistView['Retry']"),
  }
}

/** Lets the user pass the browser check that failed a request, if it was one, before it runs again. @param {unknown} error */
export async function verifyBeforeRetry(error) {
  // Also after the user closed the check, as they may have passed it before.
  if (canPassBrowserCheck(error)) await passBrowserCheck(/** @type {any} */ (error)).catch(cause => console.error('The browser check failed', cause))
}
