import i18n from '../i18n/index'

// Constructing Intl formatters is expensive and this runs once per download row.
/** @type {Map<string, Intl.NumberFormat>} */
const byteFormatterCache = new Map()

/**
 * @param {number} maximumFractionDigits
 * @returns {Intl.NumberFormat}
 */
function getByteFormatter(maximumFractionDigits) {
  const locale = i18n.global.locale.value
  const key = `${locale}|${maximumFractionDigits}`
  let formatter = byteFormatterCache.get(key)

  if (!formatter) {
    formatter = new Intl.NumberFormat([locale, 'en'], { maximumFractionDigits })
    byteFormatterCache.set(key, formatter)
  }

  return formatter
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'

  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
  const unitIndex = Math.min(Math.max(Math.floor(Math.log(bytes) / Math.log(1024)), 0), units.length - 1)
  const value = bytes / (1024 ** unitIndex)

  return `${getByteFormatter(value < 10 ? 1 : 0).format(value)} ${units[unitIndex]}`
}
