import { registerPluginOnce } from './capacitorPlugins.js'

// Android localizes all native strings, iOS its widgets and share extension.
const plugin = process.env.IS_ANDROID
  ? registerPluginOnce('AndroidUi')
  : process.env.IS_IOS ? registerPluginOnce('HomeWidgets') : null

/**
 * Shows native strings outside the renderer, such as home screen widgets, in
 * the app's language.
 * @param {string} locale the language tag, or an empty string to follow the system
 * @returns {Promise<void>}
 */
export function setNativeAppLocale(locale) {
  return plugin?.setAppLocale({ locale }) ?? Promise.resolve()
}
