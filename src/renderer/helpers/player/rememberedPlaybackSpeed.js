import { getSavedChannelPreference, savesChannelPreferenceAutomatically } from '../channel-preferences'

/**
 * Whether the next videos start at the speed the viewer picked last. Speeds that save
 * automatically belong to their channel instead.
 * @param {import('vuex').Store} store
 * @returns {boolean}
 */
export function remembersPlaybackSpeed(store) {
  return store.getters.getRememberPlaybackSpeed && !savesChannelPreferenceAutomatically(store, 'playbackSpeed')
}

/**
 * Makes a speed the viewer picked the default one, unless the channel has its own.
 * Not for music and live streams, which start at normal speed.
 * @param {import('vuex').Store} store
 * @param {string} channelKey see `CHANNEL_PREFERENCE_TYPES`
 * @param {number} rate
 */
export function rememberPlaybackSpeed(store, channelKey, rate) {
  if (remembersPlaybackSpeed(store) && getSavedChannelPreference(store, channelKey, 'playbackSpeed') === undefined) {
    store.dispatch('updateDefaultPlayback', rate)
  }
}
