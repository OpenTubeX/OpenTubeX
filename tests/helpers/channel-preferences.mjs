import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync(new URL('../../src/renderer/helpers/channel-preferences.js', import.meta.url), 'utf8')

/** The store-facing part of `channel-preferences.js`, without its imports. */
export const channelPreferences = vm.runInNewContext(
  source.slice(source.indexOf('export const CHANNEL_PREFERENCE_TYPES'), source.indexOf('/**\n * @typedef {{ name:'))
    .replaceAll('export ', '') +
    '\n({ autoSaveChannelPreference, getSavedChannelPreference, removeChannelPreference, saveChannelPreference, CHANNEL_PREFERENCE_TYPES })',
  { console }
)
