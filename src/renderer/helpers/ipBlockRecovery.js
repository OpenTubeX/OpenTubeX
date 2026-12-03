import { forgetLocalApiIpAddressState } from './api/local'
import { forgetUnreachableGoogleVideoHosts } from './player/googleVideoFallback'
import { forgetYtDlpPlaybackSourcesInMemory } from './player/ytDlpPlayback'

/**
 * Forgets this window's state tied to the IP address that the IP block
 * recovery script may have replaced. The main process resets its own state,
 * including the stored yt-dlp sources, before the run finishes.
 */
export function forgetPreviousIpAddress() {
  forgetLocalApiIpAddressState()
  forgetUnreachableGoogleVideoHosts()
  forgetYtDlpPlaybackSourcesInMemory()
}
