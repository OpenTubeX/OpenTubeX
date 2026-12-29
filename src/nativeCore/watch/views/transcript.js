// @ts-check
// The transcript of the video, from the WebView interface's panel, which reads
// the captions and removes YouTube's repeated lines.
import { filterTranscriptSegments } from '../../../renderer/components/WatchVideoTranscript/transcriptSearch.js'
import i18n from '../../../renderer/i18n/index'
import { PAGE_SIZE } from './upNext.js'
import { iconName, readPart } from './video.js'

/** @type {any} */
const t = i18n.global.t

/** @param {import('../WatchSession.js').WatchSession} session */
function getTranscript(session) {
  const part = session.parts.transcript
  if (!part) throw new Error('No transcript is open')
  return part
}

/** @param {import('../WatchSession.js').WatchSession} session */
export function transcriptView(session) {
  const transcript = readPart(session, 'transcript')
  if (!transcript) return null
  return {
    loading: transcript.isLoading,
    message: !transcript.isLoading && transcript.statusMessage !== ''
      ? {
          text: transcript.statusMessage,
          icon: iconName(transcript.statusIcon),
          action: transcript.statusFailed
            ? t('User Playlists.SinglePlaylistView.Retry')
            : transcript.translationSkipped ? t('Video.Transcript.Translate') : null,
        }
      : null,
    languages: transcript.props.captions.map((/** @type {any} */ caption) => caption.label),
    language: Number(transcript.selectedCaptionIndex),
    /** Counts the loaded texts, so that the app reads them again only when they changed. */
    segmentCount: transcript.segments.length,
    activeIndex: transcript.activeSegmentIndex,
    query: transcript.searchQuery,
  }
}

/** @param {import('../WatchSession.js').WatchSession} session @param {{ offset?: number, limit?: number, query?: string }} input */
export function transcriptSegments(session, { offset = 0, limit = PAGE_SIZE, query = '' }) {
  const segments = filterTranscriptSegments(getTranscript(session).segments.value, query.trim().toLocaleLowerCase())
  return {
    offset,
    count: segments.length,
    items: segments.slice(offset, offset + Math.min(limit, PAGE_SIZE)).map((/** @type {any} */ { index, start, end, text, activeUntil, timestamp }) => ({ index, start, end, text, activeUntil, timestamp })),
  }
}

export const transcriptActions = {
  /** @param {import('../WatchSession.js').WatchSession} session @param {{ index: number }} input */
  language: (session, { index }) => getTranscript(session).selectCaptionLanguage(index),
  /** Loads it again, or translates it after all. @param {import('../WatchSession.js').WatchSession} session */
  retry: session => getTranscript(session).retryTranscript(),
  /** Seeks to a line and plays on from there. @param {import('../WatchSession.js').WatchSession} session @param {{ start: number }} input */
  play: (session, { start }) => session.vm.value.playTranscriptSegment(start),
  /** @param {import('../WatchSession.js').WatchSession} session */
  copy: session => getTranscript(session).copyTranscript(),
  /** @param {import('../WatchSession.js').WatchSession} session */
  save: session => getTranscript(session).saveTranscript(),
}
