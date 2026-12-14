import * as baseHandlers from '../datastores/handlers/base.js'
import { createDefaultSettings } from '../settingsDefaults.js'
import { normalizeYatteeServerUrl } from '../apiBackends.js'

// The defaults the Electron renderer shows, which always supports the local API.
const DEFAULT_SETTINGS = createDefaultSettings({ supportsLocalApi: true, isElectron: true })

/**
 * The value the app uses for a setting that was never saved.
 * @param {string} key
 * @returns {any} undefined for settings without a default
 */
export function settingDefault(key) {
  return Object.hasOwn(DEFAULT_SETTINGS, key) ? structuredClone(DEFAULT_SETTINGS[key]) : undefined
}

/**
 * The value of a saved setting document, or the default while it was never
 * saved or holds no value.
 * @param {string} key
 * @param {{ value?: unknown } | null | undefined} doc
 * @returns {any}
 */
export function settingValue(key, doc) {
  return doc?.value ?? settingDefault(key)
}

/**
 * Reads a setting, or its default while it was never saved. Read the store
 * directly where unset and default values need to be told apart.
 * @param {string} key
 * @returns {Promise<any>}
 */
export async function readSetting(key) {
  return settingValue(key, await baseHandlers.settings._findOne(key))
}

/**
 * @template {string} Key
 * @param {Key[]} keys
 * @returns {Promise<Record<Key, any>>}
 */
export async function readSettings(keys) {
  const values = await Promise.all(keys.map(readSetting))
  return /** @type {Record<Key, any>} */ (Object.fromEntries(keys.map((key, index) => [key, values[index]])))
}

/** The API server the user configured, which may run on a private network */
export async function getConfiguredApiServerUrl() {
  if (await readSetting('backendPreference') === 'yattee') {
    return normalizeYatteeServerUrl(await readSetting('yatteeServerUrl'))
  }
  return await readSetting('defaultInvidiousInstance')
}
