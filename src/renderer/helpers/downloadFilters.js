import { createLocalSearch, defineSearchFields, matchesLocalSearch } from './localSearch.js'

export function downloadFormats(download) {
  const paths = download.destinations?.length ? download.destinations : [download.destination]
  const fileFormats = download.files?.map(file => file.extension).filter(Boolean) ?? []
  // Android and iOS list the saved chat of a Twitch VOD with the media, also once the file is gone
  return [...new Set([...fileFormats, ...paths.map(path => path?.match(/\.([a-z0-9]+)(?:[?#]|$)/i)?.[1])]
    .filter(Boolean).map(format => format.toLowerCase()))].filter(format => format !== 'json')
}

const DOWNLOAD_SEARCH_FIELDS = defineSearchFields(['title', download => download.files?.flatMap(file => [file.title, file.author])])

/**
 * The sort orders of completed downloads.
 * @param {(key: string) => string} t
 */
export function downloadSortOrders(t) {
  return [
    { value: 'date-desc', label: t('Subscriptions.Newest First') },
    { value: 'date-asc', label: t('Subscriptions.Oldest First') },
    { value: 'title-asc', label: t('Playlist.Sort By.VideoTitleAscending') },
    { value: 'title-desc', label: t('Playlist.Sort By.VideoTitleDescending') },
    { value: 'channel-asc', label: t('Playlist.Sort By.AuthorAscending') },
    { value: 'channel-desc', label: t('Playlist.Sort By.AuthorDescending') },
    { value: 'size-desc', label: t('Downloads.Largest First') },
    { value: 'size-asc', label: t('Downloads.Smallest First') },
  ]
}

function downloadChannel(download) {
  return download.files?.find(file => file.author)?.author ?? download.author ?? ''
}

/** Compares by name, the ones without a name last. */
function compareNames(a, b, collator, descending) {
  if (a === '' || b === '') return Number(a === '') - Number(b === '')
  return descending ? collator.compare(b, a) : collator.compare(a, b)
}

export function filterCompletedDownloads(downloads, { query, format, period, sort, locale }, now = Date.now()) {
  const search = createLocalSearch(query, { locale })
  const today = new Date(now)
  const start = new Date(today.getFullYear(), period === 'year' ? 0 : today.getMonth(), period === 'week' ? today.getDate() - ((today.getDay() + 6) % 7) : 1).getTime()
  // Episode 2 comes before episode 10
  const collator = new Intl.Collator([locale, 'en'].filter(Boolean), { numeric: true })
  const descending = sort.endsWith('-desc')
  return downloads.filter(download => {
    if (search !== null && !matchesLocalSearch(search, download, DOWNLOAD_SEARCH_FIELDS)) return false
    if (format && !downloadFormats(download).includes(format)) return false
    if (period && (!Number.isFinite(download.completedAt) || download.completedAt < start)) return false
    return true
  }).sort((a, b) => {
    if (sort === 'size-desc') return (b.sizeBytes ?? -1) - (a.sizeBytes ?? -1) || b.id - a.id
    if (sort === 'size-asc') return (a.sizeBytes ?? Infinity) - (b.sizeBytes ?? Infinity) || b.id - a.id
    if (sort.startsWith('title-')) return compareNames(a.title ?? '', b.title ?? '', collator, descending) || b.id - a.id
    if (sort.startsWith('channel-')) {
      return compareNames(downloadChannel(a), downloadChannel(b), collator, descending) ||
        compareNames(a.title ?? '', b.title ?? '', collator, false) || b.id - a.id
    }
    if (sort === 'date-asc') return (a.completedAt ?? Infinity) - (b.completedAt ?? Infinity) || a.id - b.id
    return (b.completedAt ?? -1) - (a.completedAt ?? -1) || b.id - a.id
  })
}
