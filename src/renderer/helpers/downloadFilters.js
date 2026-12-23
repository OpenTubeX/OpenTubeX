import { createLocalSearch, defineSearchFields, matchesLocalSearch } from './localSearch.js'

export function downloadFormats(download) {
  // Android and iOS list the saved chat of a Twitch VOD with the media
  const isMedia = path => !download.chatFile || path !== download.chatFile
  const paths = (download.destinations?.length ? download.destinations : [download.destination]).filter(isMedia)
  const fileFormats = download.files?.filter(file => isMedia(file.path)).map(file => file.extension).filter(Boolean) ?? []
  return [...new Set([...fileFormats, ...paths.map(path => path?.match(/\.([a-z0-9]+)(?:[?#]|$)/i)?.[1])]
    .filter(Boolean).map(format => format.toLowerCase()))]
}

const DOWNLOAD_SEARCH_FIELDS = defineSearchFields(['title', download => download.files?.flatMap(file => [file.title, file.author])])

export function filterCompletedDownloads(downloads, { query, format, period, sort, locale }, now = Date.now()) {
  const search = createLocalSearch(query, { locale })
  const today = new Date(now)
  const start = new Date(today.getFullYear(), period === 'year' ? 0 : today.getMonth(), period === 'week' ? today.getDate() - ((today.getDay() + 6) % 7) : 1).getTime()
  return downloads.filter(download => {
    if (search !== null && !matchesLocalSearch(search, download, DOWNLOAD_SEARCH_FIELDS)) return false
    if (format && !downloadFormats(download).includes(format)) return false
    if (period && (!Number.isFinite(download.completedAt) || download.completedAt < start)) return false
    return true
  }).sort((a, b) => {
    if (sort === 'size-desc') return (b.sizeBytes ?? -1) - (a.sizeBytes ?? -1) || b.id - a.id
    if (sort === 'size-asc') return (a.sizeBytes ?? Infinity) - (b.sizeBytes ?? Infinity) || b.id - a.id
    if (sort === 'date-asc') return (a.completedAt ?? Infinity) - (b.completedAt ?? Infinity) || a.id - b.id
    return (b.completedAt ?? -1) - (a.completedAt ?? -1) || b.id - a.id
  })
}
