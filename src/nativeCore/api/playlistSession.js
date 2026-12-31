// @ts-check
// The playlist that a Watch page plays. The playlist's own page and the queue
// have their API elsewhere, as neither needs a video that plays.
import { defineSlices } from '../slices.js'
import { getSession } from '../watch/sessions.js'
import { pageMethods, pageSlice, useWatch } from './watch.js'

/** @typedef {import('./watch.js').SessionInput} SessionInput */

export const playlistSessionApi = {
  ...pageMethods('watchPlaylist', ['toggleLoop', 'toggleShuffle', 'toggleReverse', 'more', 'drop', 'removeWatched'], watch => watch.playlistActions),
  /** Loads the playlist up to a place, and tells where it is in the list then. @param {SessionInput & { position: number }} input */
  'watchPlaylist.loadUntil': async input => (await useWatch()).loadPlaylistUntil(getSession(input), input),
}

defineSlices({
  'watchPlaylist.state': pageSlice((watch, session) => watch.playlistView(session)),
})
