import { runCooperatively } from './cooperativeTask.js'
import { hasFuzzyTextMatch, normalizeSearchText, textCharacterMask } from './textSearch.js'

/**
 * Reads a searched field of a record: a property name, or a function for
 * computed fields. A field holds a string, a list of strings, or nothing.
 * @typedef {string | ((item: any) => unknown)} SearchField
 */

/**
 * @typedef {object} SearchFields
 * @property {readonly SearchField[]} fields the fuzzy fields, then the exact ones, then the identifiers
 * @property {number} fuzzyCount
 * @property {number} termCount the number of fuzzy and exact fields
 */

/**
 * @typedef {object} SearchTerm
 * @property {string} text
 * @property {boolean} exact whether the term only matches as typed
 * @property {number} [mask] precomputed `textCharacterMask(text)`
 * @property {string} [compactText] `text` without spaces
 * @property {number} [compactMask] precomputed `textCharacterMask(compactText)`
 */

/**
 * @typedef {object} LocalSearch
 * @property {string} text the whole query, normalized like the terms
 * @property {SearchTerm[]} terms
 * @property {boolean} caseSensitive
 * @property {string} locale
 */

/**
 * @typedef {object} LocalSearchOptions
 * @property {boolean} [caseSensitive] match the terms as typed, without fuzzy matching
 * @property {string} [locale] the locale that lowercases the text
 */

/**
 * The fields a search looks through. Each term of a query must occur in one of
 * the fuzzy or exact fields. Terms with typos or skipped letters only match the
 * fuzzy fields, such as titles and names. Long text, such as descriptions,
 * would match nearly any term fuzzily somewhere, so its exact fields need the
 * term as typed. Identifiers, such as IDs and addresses, only match a query
 * they contain as a whole, as short terms would match parts of most of them.
 * Matches cache the normalized text of each record per definition, so define
 * the fields once rather than per search.
 * @param {SearchField[]} fuzzy
 * @param {{ exact?: SearchField[], identifiers?: SearchField[] }} [options]
 * @returns {SearchFields}
 */
export function defineSearchFields(fuzzy, { exact = [], identifiers = [] } = {}) {
  return Object.freeze({
    fields: Object.freeze([...fuzzy, ...exact, ...identifiers]),
    fuzzyCount: fuzzy.length,
    termCount: fuzzy.length + exact.length
  })
}

/**
 * Splits a query into the terms that each match must contain. A quoted phrase
 * only matches as typed, which also finds text that fuzzy matches would bury.
 * @param {string} query
 * @param {LocalSearchOptions} [options]
 * @returns {LocalSearch | null} null for a query without terms
 */
export function createLocalSearch(query, { caseSensitive = false, locale = 'en-US' } = {}) {
  const normalize = caseSensitive ? value => value.trim().replaceAll(/\s+/g, ' ') : value => normalizeSearchText(value, locale)
  /** @type {SearchTerm[]} */
  const terms = []
  for (const match of query.matchAll(/"([^"]*)"|[^\s"]+/g)) {
    const phrase = match[1] !== undefined
    const text = normalize(match[1] ?? match[0])
    if (text !== '') {
      const exact = phrase || caseSensitive
      if (exact || text.length < 3) {
        terms.push({ text, exact })
      } else {
        const mask = textCharacterMask(text)
        const compactText = text.includes(' ') ? text.replaceAll(' ', '') : text
        const compactMask = compactText === text ? mask : textCharacterMask(compactText)
        terms.push({ text, exact, mask, compactText, compactMask })
      }
    }
  }
  if (terms.length === 0) return null
  return { text: normalize(query.replaceAll('"', ' ')), terms, caseSensitive, locale }
}

/**
 * @param {any} item
 * @param {SearchField} field
 */
function readField(item, field) {
  return typeof field === 'function' ? field(item) : item?.[field]
}

/**
 * @param {unknown} value
 * @param {string[]} texts
 */
function appendTexts(value, texts) {
  if (typeof value === 'string') {
    texts.push(value)
  } else if (Array.isArray(value)) {
    for (const entry of value) {
      if (typeof entry === 'string') texts.push(entry)
    }
  }
}

/**
 * @typedef {object} SearchText
 * @property {unknown[]} values the field values the texts come from
 * @property {string} locale
 * @property {string[]} texts the texts of the fuzzy fields, then of the exact ones, then of the identifiers
 * @property {number[]} masks `textCharacterMask` of each fuzzy text
 * @property {number} fuzzyCount the number of texts of fuzzy fields
 * @property {number} termCount the number of texts of fuzzy and exact fields
 */

/**
 * @param {any} item
 * @param {SearchFields} definition
 * @param {(text: string) => string} normalize
 * @param {string} locale
 * @param {boolean} withMasks
 * @returns {SearchText}
 */
function readSearchText(item, definition, normalize, locale, withMasks) {
  const values = []
  const rawTexts = []
  let fuzzyCount = 0
  let termCount = 0
  for (let index = 0; index < definition.fields.length; index++) {
    if (index === definition.fuzzyCount) fuzzyCount = rawTexts.length
    if (index === definition.termCount) termCount = rawTexts.length
    const value = readField(item, definition.fields[index])
    values.push(value)
    appendTexts(value, rawTexts)
  }
  if (definition.fuzzyCount === definition.fields.length) fuzzyCount = rawTexts.length
  if (definition.termCount === definition.fields.length) termCount = rawTexts.length
  const texts = rawTexts.map(normalize)
  const masks = withMasks ? texts.slice(0, fuzzyCount).map(text => textCharacterMask(text)) : []
  return { values, locale, texts, masks, fuzzyCount, termCount }
}

/** @type {WeakMap<SearchFields, WeakMap<object, SearchText>>} */
const searchTextCache = new WeakMap()

/**
 * The normalized text of a record, kept for the next search, as each keystroke
 * searches every record again.
 * @param {any} item
 * @param {SearchFields} definition
 * @param {string} locale
 * @returns {SearchText}
 */
function normalizedSearchText(item, definition, locale) {
  const cacheable = typeof item === 'object' && item !== null
  let cache = searchTextCache.get(definition)
  if (cacheable) {
    const cached = cache?.get(item)
    if (cached !== undefined && cached.locale === locale && hasValues(item, definition, cached.values)) return cached
  }
  const searchText = readSearchText(item, definition, text => normalizeSearchText(text, locale), locale, true)
  if (cacheable) {
    if (cache === undefined) {
      cache = new WeakMap()
      searchTextCache.set(definition, cache)
    }
    cache.set(item, searchText)
  }
  return searchText
}

/**
 * Zero-allocation direct matching for case-sensitive searches: since fields
 * need no normalization, checking them directly avoids WeakMap lookups and
 * per-record wrapper array allocations on every keystroke.
 * @param {LocalSearch} search
 * @param {any} item
 * @param {SearchFields} definition
 * @returns {boolean}
 */
function matchesCaseSensitive(search, item, definition) {
  const fields = definition.fields
  const termCount = definition.termCount
  for (let index = termCount; index < fields.length; index++) {
    const value = readField(item, fields[index])
    if (typeof value === 'string') {
      if (value.includes(search.text)) return true
    } else if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        if (typeof value[i] === 'string' && value[i].includes(search.text)) return true
      }
    }
  }
  const terms = search.terms
  for (let t = 0; t < terms.length; t++) {
    const needle = terms[t].text
    let matched = false
    for (let index = 0; index < termCount; index++) {
      const value = readField(item, fields[index])
      if (typeof value === 'string') {
        if (value.includes(needle)) { matched = true; break }
      } else if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
          if (typeof value[i] === 'string' && value[i].includes(needle)) { matched = true; break }
        }
        if (matched) break
      }
    }
    if (!matched) return false
  }
  return true
}

/**
 * @param {any} item
 * @param {SearchFields} definition
 * @param {unknown[]} values
 */
function hasValues(item, definition, values) {
  for (let index = 0; index < definition.fields.length; index++) {
    if (readField(item, definition.fields[index]) !== values[index]) return false
  }
  return true
}

/**
 * @param {SearchTerm} term
 * @param {SearchText} searchText
 */
function matchesTerm(term, { texts, masks, fuzzyCount, termCount }) {
  for (let index = 0; index < termCount; index++) {
    if (texts[index].includes(term.text)) return true
  }
  // Fuzzy matching costs far more, so it only runs when no field contains the term
  if (term.exact) return false
  for (let index = 0; index < fuzzyCount; index++) {
    if (hasFuzzyTextMatch(term.text, texts[index], masks[index], term.mask, term.compactMask, term.compactText)) return true
  }
  return false
}

/**
 * Whether the fields of a record contain every term of a search, each in any
 * of them, with typos and skipped letters in the fuzzy fields, or whether an
 * identifier of the record contains the whole query.
 * @param {LocalSearch} search
 * @param {any} item
 * @param {SearchFields} definition
 * @returns {boolean}
 */
export function matchesLocalSearch(search, item, definition) {
  if (search.caseSensitive) return matchesCaseSensitive(search, item, definition)
  const searchText = normalizedSearchText(item, definition, search.locale)
  for (let index = searchText.termCount; index < searchText.texts.length; index++) {
    if (searchText.texts[index].includes(search.text)) return true
  }
  for (const term of search.terms) {
    if (!matchesTerm(term, searchText)) return false
  }
  return true
}

const COOPERATIVE_YIELD_STRIDE = 64

/**
 * Yields periodically while collecting matches in their order.
 * @template T
 * @param {Iterable<T>} items
 * @param {(item: T) => boolean} predicate
 * @returns {Generator<void, T[], void>}
 */
function * filterSteps(items, predicate) {
  const matches = []
  let sinceYield = 0
  for (const item of items) {
    if (++sinceYield >= COOPERATIVE_YIELD_STRIDE) {
      sinceYield = 0
      yield
    }
    if (predicate(item)) matches.push(item)
  }
  return matches
}

/**
 * The records that match a query, in their order. Returns `items` itself for a
 * query without terms.
 * @template T
 * @param {T[]} items
 * @param {string} query
 * @param {SearchFields} definition
 * @param {LocalSearchOptions} [options]
 * @returns {T[]}
 */
export function filterBySearch(items, query, definition, options) {
  const search = createLocalSearch(query, options)
  if (search === null) return items
  const matches = []
  for (let index = 0; index < items.length; index++) {
    const item = items[index]
    if (matchesLocalSearch(search, item, definition)) matches.push(item)
  }
  return matches
}

/**
 * Runs the same search in batches that let input and rendering run between
 * them, for lists that grow with the library. Resolves to null when cancelled.
 * @template T
 * @param {T[]} items
 * @param {string} query
 * @param {SearchFields} definition
 * @param {LocalSearchOptions} [options]
 * @param {() => boolean} [isCancelled]
 * @returns {Promise<T[] | null>}
 */
export function filterBySearchAsync(items, query, definition, options, isCancelled) {
  const search = createLocalSearch(query, options)
  if (search === null) return Promise.resolve(items)
  return runCooperatively(filterSteps(items, item => matchesLocalSearch(search, item, definition)), isCancelled)
}

/**
 * @param {any} item
 * @param {SearchFields} definition
 */
function readFields(item, definition) {
  for (const field of definition.fields) readField(item, field)
}

/**
 * Reads the fields that a search of the records reads. A reactive effect that
 * calls this runs again when a record is edited, and can then search again,
 * which it cannot track itself across the batches of `filterBySearchAsync`.
 * @param {unknown[]} items
 * @param {SearchFields} definition
 */
export function readSearchFields(items, definition) {
  for (const item of items) readFields(item, definition)
}

/** The title and channel of videos */
export const VIDEO_SEARCH_FIELDS = defineSearchFields(['title', 'author'])

const PLAYLIST_SEARCH_FIELDS = defineSearchFields(['playlistName'])

/**
 * Yields between playlists and between their videos, as a playlist can hold
 * thousands of them.
 * @template {{ playlistName?: unknown, videos?: unknown[] }} T
 * @param {T[]} playlists
 * @param {LocalSearch} search
 * @param {boolean} matchVideos
 * @returns {Generator<void, T[], void>}
 */
function * playlistSearchSteps(playlists, search, matchVideos) {
  const matches = []
  let sinceYield = 0
  for (const playlist of playlists) {
    if (++sinceYield >= COOPERATIVE_YIELD_STRIDE) {
      sinceYield = 0
      yield
    }
    if (typeof playlist.playlistName !== 'string') continue
    if (matchesLocalSearch(search, playlist, PLAYLIST_SEARCH_FIELDS)) {
      matches.push(playlist)
      continue
    }
    if (!matchVideos || !Array.isArray(playlist.videos)) continue
    for (const video of playlist.videos) {
      if (++sinceYield >= COOPERATIVE_YIELD_STRIDE) {
        sinceYield = 0
        yield
      }
      if (matchesLocalSearch(search, video, VIDEO_SEARCH_FIELDS)) {
        matches.push(playlist)
        break
      }
    }
  }
  return matches
}

/**
 * Reads the fields that a playlist search reads. A reactive effect that calls
 * this runs again when a playlist is renamed or a video edited, and can then
 * search again, which it cannot track itself across its batches.
 * @param {{ playlistName?: unknown, videos?: unknown[] }[]} playlists
 * @param {boolean} matchVideos
 */
export function readPlaylistSearchFields(playlists, matchVideos) {
  for (const playlist of playlists) {
    readFields(playlist, PLAYLIST_SEARCH_FIELDS)
    if (!matchVideos || !Array.isArray(playlist.videos)) continue
    for (const video of playlist.videos) readFields(video, VIDEO_SEARCH_FIELDS)
  }
}

/**
 * The playlists whose name matches a query, or that hold a video whose title
 * and channel match it, in their order. Resolves to null when cancelled.
 * @template {{ playlistName?: unknown, videos?: unknown[] }} T
 * @param {T[]} playlists
 * @param {string} query
 * @param {{ matchVideos?: boolean, locale?: string }} [options]
 * @param {() => boolean} [isCancelled]
 * @returns {Promise<T[] | null>}
 */
export function filterPlaylistsBySearchAsync(playlists, query, { matchVideos = false, locale } = {}, isCancelled = undefined) {
  const search = createLocalSearch(query, { locale })
  if (search === null) return Promise.resolve(playlists)
  return runCooperatively(playlistSearchSteps(playlists, search, matchVideos), isCancelled)
}

/**
 * The playlists whose name matches a query, in their order
 * @template {{ playlistName?: unknown }} T
 * @param {T[]} playlists
 * @param {string} query
 * @param {string} [locale]
 * @returns {T[]}
 */
export function filterPlaylistsBySearch(playlists, query, locale) {
  const search = createLocalSearch(query, { locale })
  if (search === null) return playlists
  const matches = []
  for (let index = 0; index < playlists.length; index++) {
    const playlist = playlists[index]
    if (typeof playlist.playlistName !== 'string') continue
    if (matchesLocalSearch(search, playlist, PLAYLIST_SEARCH_FIELDS)) matches.push(playlist)
  }
  return matches
}

/** The name and handle of channels, and their ID as typed */
export const CHANNEL_SEARCH_FIELDS = defineSearchFields(['name', 'handle'], { identifiers: ['id'] })
