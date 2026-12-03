import { forgetDirectPlayerFallback } from './api/direct-player'
import { forgetLocalApiIpAddressState } from './api/local'
import { forgetVisionOsStreamsFallback } from './api/visionos-streams'
import { forgetUnreachableGoogleVideoHosts } from './player/googleVideoFallback'
import { forgetYtDlpPlaybackSourcesOfPreviousIpAddress } from './player/ytDlpPlayback'

/**
 * Forgets this window's state tied to the IP address that the IP block
 * recovery script may have replaced. The main process resets its own state,
 * including the stored yt-dlp sources, before the run finishes.
 */
export function forgetPreviousIpAddress() {
  forgetLocalApiIpAddressState()
  forgetDirectPlayerFallback()
  forgetVisionOsStreamsFallback()
  forgetUnreachableGoogleVideoHosts()
  forgetYtDlpPlaybackSourcesOfPreviousIpAddress()
}
