import { shallowRef } from 'vue'

import { useFeedAutoRefresh } from './useFeedAutoRefresh'
import { storedTimestamp } from '../helpers/feedRefreshState'

const CHECK_INTERVAL_MS = 60 * 60 * 1000

/** The deadline is shared, so that only one window checks the playlists. */
const nextCheck = storedTimestamp('playlistSourcesNextCheck', 'the next check of the source playlists')

/**
 * Adds the new videos of their source to the playlists set to do so, every
 * hour while the app is open and at startup when that is overdue.
 * @param {import('vue').Ref<boolean>} dataReady Whether the settings have loaded
 */
export function usePlaylistSourceChecks(dataReady) {
  return useFeedAutoRefresh(dataReady, {
    lockName: 'opentubex-playlist-sources-check',
    getInterval: () => CHECK_INTERVAL_MS,
    nextAutoRefresh: nextCheck.ref,
    loadNextAutoRefresh: nextCheck.load,
    setNextAutoRefresh: nextCheck.set,
    refreshing: shallowRef(false),
    refresh: async () => (await import('../helpers/playlistTasks')).checkPlaylistSources()
  })
}
