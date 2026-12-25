// @ts-check

// Mutations that change no playlist. Every other one counts, so a new mutation
// can only cause a needless merge, not hide an edit from sync.
const OTHER_MUTATIONS = new Set([
  'setPlaylistsReady',
  'setPlaylistsDeferred',
  'setPlaylistsScope',
  'setScopedQuickBookmarkTarget',
])

let revision = 0

/** Counts playlist changes, so a sync can tell whether any happened since its last merge. */
export const playlistChanges = {
  get revision() { return revision },

  /** @param {string} type The type of a playlists store mutation */
  record(type) {
    if (!OTHER_MUTATIONS.has(type)) revision++
  },
}
