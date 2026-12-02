// @ts-check

/**
 * The oldest yt-dlp whose default player clients provide every audio track and
 * the HLS manifests that YouTube playback uses. Older releases still play, but
 * without alternate audio tracks.
 */
export const MINIMUM_RECOMMENDED_YT_DLP_VERSION = '2026.08.19'

/**
 * The oldest yt-dlp that can still solve the challenges of YouTube's player for
 * signed-in sessions, so it matters only with a cookie source. The yt-dlp bundled
 * on Android and iOS must be at least this version.
 */
export const MINIMUM_SIGNED_IN_YT_DLP_VERSION = '2026.11.23'

/**
 * @param {boolean} signedIn whether playback can use a configured cookie source
 */
export function minimumRecommendedYtDlpVersion(signedIn) {
  return signedIn ? MINIMUM_SIGNED_IN_YT_DLP_VERSION : MINIMUM_RECOMMENDED_YT_DLP_VERSION
}

/**
 * Whether a yt-dlp release, including nightlies like 2026.11.24.232912, predates
 * the minimum recommended version. Unknown versions are not reported.
 * @param {string | null | undefined} version
 * @param {boolean} signedIn whether playback can use a configured cookie source
 */
export function isOutdatedYtDlpVersion(version, signedIn) {
  const date = /^\d{4}\.\d{2}\.\d{2}/.exec(version ?? '')?.[0]
  return date !== undefined && date < minimumRecommendedYtDlpVersion(signedIn)
}
