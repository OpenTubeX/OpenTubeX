// @ts-check
// The app owns the media session and Android's playback service, and knows from
// the slices of a page what the media controls show and can skip to. The pages
// only tell it here that a video will play once it has loaded, for which the
// service has to run before the app hides, or that it won't after all.
import { findTabSession } from '../watch/sessions.js'

/**
 * @param {string} tabId
 * @param {boolean} expected
 */
const tell = (tabId, expected) => findTabSession(tabId)?.notify('expectsVideo', { expected })

/** @type {Record<string, (tabId: string, ...args: any[]) => any>} */
export const tabMediaCoordinator = {
  holdPlaybackStart: tabId => tell(tabId, true),
  releasePlaybackStart: tabId => tell(tabId, false),
  isPlaying: tabId => findTabSession(tabId)?.player.value?.state.report.paused === false,
  // The service stays for a while after a video has ended, and the notification offers to play it again.
  releaseEndedPlayback() {},
  setActionHandlers() {},
  setMetadata() {},
}
