import splitArguments from 'string-argv'

import { isDeniedCustomArgument } from '../../ytDlpArguments.js'

// GrapheneOS can block the native libraries that youtubedl-android unpacks into app data.
const BLOCKED_NATIVE_LIBRARY = /couldn't map "[^"]*\/youtubedl-android\/[^"]*" segment \d+: Permission denied/

/**
 * Whether Android refused to load yt-dlp's native libraries, which no yt-dlp update can fix.
 * @param {string} error
 * @returns {boolean}
 */
function isBlockedNativeCodeError(error) {
  return BLOCKED_NATIVE_LIBRARY.test(error)
}

/**
 * Whether updating or switching yt-dlp could help with a failed download. It can't when Android
 * blocked its native code or the process was killed.
 * @param {string} error
 * @returns {boolean}
 */
export function suggestsYtDlpUpdate(error) {
  return error !== 'DOWNLOAD_STOPPED_UNEXPECTEDLY' && !isBlockedNativeCodeError(error)
}

/**
 * Translate application errors while preserving yt-dlp's diagnostic output.
 * @param {string} error
 * @param {(key: string) => string} translate
 * @returns {string}
 */
export function downloadErrorMessage(error, translate) {
  if (error === 'DOWNLOAD_EXPORT_FAILED' || error === 'download-folder-unavailable') return translate('Downloads.Export Failed')
  if (error === 'IOS_DOWNLOAD_FAILED') return translate('Downloads.Download Failed')
  if (error === 'DOWNLOAD_STOPPED_UNEXPECTEDLY') return translate('Downloads.Download Stopped Unexpectedly')
  if (error === 'INVALID_MEDIA_URL') return translate('Video.Invalid Media URL')
  if (isBlockedNativeCodeError(error)) return translate('Downloads.Native Code Blocked')
  return error
}

/**
 * The toast for a download that could not start. Names the rejected option when the
 * custom arguments contain one.
 * @param {{ error?: string } | null} result
 * @param {string | undefined} customArgs
 * @param {string} globalArgs
 * @param {(key: string, values?: Record<string, string>) => string} translate
 * @returns {string}
 */
export function downloadStartFailedMessage(result, customArgs, globalArgs, translate) {
  if (result?.error === 'unsupported-custom-argument') {
    const option = [...splitArguments(globalArgs || ''), ...splitArguments(customArgs || '')].find(isDeniedCustomArgument)
    // Non-breaking hyphens keep a line break out of the option's leading dashes.
    if (option !== undefined) return translate('Downloads.Unsupported yt-dlp Option', { option: option.replaceAll('-', '\u2011') })
  }
  if (result?.error === 'invalid-time-range') return translate('Downloads.Time Range Invalid')
  return translate(result?.error === 'download-folder-unavailable' ? 'Downloads.Export Failed' : 'Downloads.Download Failed')
}
