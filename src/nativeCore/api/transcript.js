// @ts-check
// The transcript of an open Watch page, and captions as cues for the player.
import { defineSlices } from '../slices.js'
import { getSession } from '../watch/sessions.js'
import { pageMethods, pageSlice, useWatch } from './watch.js'

/** @typedef {import('./watch.js').SessionInput} SessionInput */

export const transcriptApi = {
  ...pageMethods('transcript', ['language', 'retry', 'play', 'copy', 'save'], watch => watch.transcriptActions),
  /** The lines, or those that a search finds. @param {SessionInput & { offset?: number, limit?: number, query?: string }} input */
  'transcript.segments': async input => (await useWatch()).transcriptSegments(getSession(input), input),
  /** @param {{ url: string, automatic?: boolean, tracks?: { url: string }[] }} input @param {{ signal: AbortSignal }} context */
  'captions.load': async (input, { signal }) => (await useWatch()).loadCaptions(input, signal),
  /** @param {{ fileName: string, text: string, usedLabels?: string[] }} input */
  'captions.readFile': async input => (await useWatch()).readLocalCaptions(input),
}

defineSlices({
  'transcript.state': pageSlice((watch, session) => watch.transcriptView(session)),
})
