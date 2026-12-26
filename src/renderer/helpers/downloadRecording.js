import { formatBytes } from './fileSize'
import { formatDurationAsTimestamp } from './utils'

/**
 * @param {{ recordedSeconds?: number, recordedBytes?: number }} download
 * @param {(key: string) => string} t
 */
export function recordingStatusText(download, t) {
  return [
    t('Downloads.Recording'),
    Number.isFinite(download.recordedSeconds) ? formatDurationAsTimestamp(download.recordedSeconds) : '',
    Number.isFinite(download.recordedBytes) ? formatBytes(download.recordedBytes) : ''
  ].filter(Boolean).join(' • ')
}
