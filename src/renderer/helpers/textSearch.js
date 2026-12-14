const DEFAULT_CASE_LOCALES = new Set(['en-US', 'en-GB', 'de-DE'])

/**
 * Normalizes search text without losing words written in non-Latin scripts.
 * @param {string} value
 * @param {string} locale
 * @returns {string}
 */
export function normalizeSearchText(value, locale) {
  // English and German use default Unicode casing. Avoid repeatedly parsing
  // their locale tags while retaining locale-specific casing for other locales.
  const lowercase = DEFAULT_CASE_LOCALES.has(locale) ? value.toLowerCase() : value.toLocaleLowerCase(locale)
  // Decomposition leaves ASCII unchanged and finds no marks in it
  return (NON_ASCII.test(lowercase) ? lowercase.normalize('NFKD').replaceAll(/\p{Mark}/gu, '') : lowercase)
    .replaceAll(/\s+/g, ' ')
    .trim()
}

const NON_ASCII = /[^\0-\x7f]/

// Rows reused by every comparison, as searches compare hundreds of thousands of words
let rowBuffers = [new Float64Array(64), new Float64Array(64), new Float64Array(64)]

/**
 * The edit distance between `first` and `second.slice(start, end)`, or
 * Infinity once it exceeds `maximum`.
 */
function editDistance(first, second, start, end, maximum) {
  const length = end - start
  if (rowBuffers[0].length < length + 2) {
    const size = Math.max(length + 2, rowBuffers[0].length * 2)
    rowBuffers = [new Float64Array(size), new Float64Array(size), new Float64Array(size)]
  }
  // A match can never leave the diagonal band allowed by the edit budget.
  // Three rows retain adjacent transpositions without a full quadratic matrix.
  let [previousPrevious, previous, current] = rowBuffers
  previousPrevious.fill(Infinity, 0, length + 2)
  for (let column = 0; column <= length; column++) previous[column] = column
  current.fill(Infinity, 0, length + 2)
  for (let row = 1; row <= first.length; row++) {
    const bandStart = Math.max(1, row - maximum)
    const bandEnd = Math.min(length, row + maximum)
    const character = first.charCodeAt(row - 1)
    current[bandStart - 1] = bandStart === 1 ? row : Infinity
    let minimum = current[bandStart - 1]
    for (let column = bandStart; column <= bandEnd; column++) {
      const substitutionCost = character === second.charCodeAt(start + column - 1) ? 0 : 1
      current[column] = Math.min(
        previous[column] + 1,
        current[column - 1] + 1,
        previous[column - 1] + substitutionCost
      )
      if (
        row > 1 &&
        column > 1 &&
        character === second.charCodeAt(start + column - 2) &&
        first.charCodeAt(row - 2) === second.charCodeAt(start + column - 1)
      ) {
        current[column] = Math.min(current[column], previousPrevious[column - 2] + 1)
      }
      minimum = Math.min(minimum, current[column])
    }
    if (minimum > maximum) return Infinity
    current[bandEnd + 1] = Infinity
    const spare = previousPrevious
    previousPrevious = previous
    previous = current
    current = spare
  }

  return previous[length]
}

export function findSubsequenceIndexes(query, candidate) {
  if (query.length < 3) return null

  const indexes = []
  let queryIndex = 0
  for (let candidateIndex = 0; candidateIndex < candidate.length && queryIndex < query.length; candidateIndex++) {
    if (candidate[candidateIndex] !== query[queryIndex]) continue
    indexes.push(candidateIndex)
    queryIndex++
  }

  if (queryIndex !== query.length) return null
  const span = indexes.at(-1) - indexes[0] + 1
  return span <= query.length * 2 + 2 ? indexes : null
}

/**
 * Scores the indexes `findSubsequenceIndexes` finds in `candidate.slice(start, end)`
 * without allocating them, optionally ignoring the candidate's spaces.
 */
function subsequenceScore(query, candidate, start, end, skipSpaces) {
  if (query.length < 3) return Number.POSITIVE_INFINITY

  let matched = 0
  let first = 0
  let last = 0
  let position = 0
  for (let index = start; index < end && matched < query.length; index++) {
    const character = candidate.charCodeAt(index)
    if (skipSpaces && character === 32) continue
    if (character === query.charCodeAt(matched)) {
      if (matched === 0) first = position
      last = position
      matched++
    }
    position++
  }

  if (matched !== query.length) return Number.POSITIVE_INFINITY
  const span = last - first + 1
  // The gaps between matched characters add up to the span they leave unmatched
  return span <= query.length * 2 + 2 ? 12 + first / 4 + span - query.length : Number.POSITIVE_INFINITY
}

function allowedEdits(query) {
  return query.length >= 7 ? 2 : query.length >= 4 ? 1 : 0
}

function wordScore(query, candidate, start, end) {
  const length = end - start
  const edits = allowedEdits(query)
  if (edits > 0 && Math.abs(query.length - length) <= edits) {
    const distance = editDistance(query, candidate, start, end, edits)
    if (distance <= edits) return 8 + distance * 2 + Math.abs(query.length - length) / 4
  }
  return subsequenceScore(query, candidate, start, end, false)
}

export function fuzzyWordScore(query, candidate) {
  return wordScore(query, candidate, 0, candidate.length)
}

/**
 * The characters text contains, as bits of a number, which characters can
 * share. A text without a character's bit lacks the character.
 * @param {string} text
 * @param {number} [start]
 * @param {number} [end]
 * @returns {number}
 */
export function textCharacterMask(text, start = 0, end = text.length) {
  let mask = 0
  for (let index = start; index < end; index++) mask |= 1 << (text.charCodeAt(index) & 31)
  return mask
}

/** The number of characters of the query that the mask's text lacks */
function missingCharacters(query, mask, ignoreSpaces) {
  let missing = 0
  for (let index = 0; index < query.length; index++) {
    const character = query.charCodeAt(index)
    if ((mask & (1 << (character & 31))) === 0 && !(ignoreSpaces && character === 32)) missing++
  }
  return missing
}

// The lowest scores of the fuzzy matches of words and of the whole text
const MIN_WORD_SCORE = 8
const MIN_COMPACT_SCORE = 16

/**
 * Scores how well `query` matches normalized text, lower being better, or
 * Infinity when it does not match. Searches score every record of large
 * libraries on each keystroke, so this allocates nothing.
 * @param {string} query
 * @param {string} candidate
 * @param {number} [candidateMask] `textCharacterMask(candidate)`, for callers that keep it
 * @returns {number}
 */
export function fuzzyTextScore(query, candidate, candidateMask) {
  if (candidate === query) return 0
  if (candidate.startsWith(query)) return 1 + (candidate.length - query.length) / 100

  let bestScore = Number.POSITIVE_INFINITY
  const position = candidate.indexOf(query)
  if (position !== -1) {
    // The words of the candidate, as split at each space
    for (let start = 0, index = 0; start <= candidate.length; index++) {
      let end = candidate.indexOf(' ', start)
      if (end === -1) end = candidate.length
      if (start + query.length <= end && candidate.startsWith(query, start)) {
        if (start + query.length === end) return 2 + index / 100
        bestScore = Math.min(bestScore, 3 + index / 100)
      }
      start = end + 1
    }
    bestScore = Math.min(bestScore, 4 + position / 100)
  }

  // Shorter queries only match exactly
  if (query.length < 3 || bestScore < MIN_WORD_SCORE) return bestScore
  // An edit changes one character, and subsequences have every character
  candidateMask ??= textCharacterMask(candidate)
  const edits = allowedEdits(query)
  const missing = missingCharacters(query, candidateMask, false)
  if (missing <= edits) {
    for (let start = 0, index = 0; start <= candidate.length; index++) {
      let end = candidate.indexOf(' ', start)
      if (end === -1) end = candidate.length
      const length = end - start
      if (Math.abs(query.length - length) <= edits ? missingCharacters(query, textCharacterMask(candidate, start, end), false) <= edits : missing === 0 && length >= query.length) {
        bestScore = Math.min(bestScore, wordScore(query, candidate, start, end) + index / 100)
      }
      start = end + 1
    }
  }

  if (bestScore < MIN_COMPACT_SCORE || missingCharacters(query, candidateMask, true) > 0) return bestScore
  const compactQuery = query.includes(' ') ? query.replaceAll(' ', '') : query
  return Math.min(bestScore, subsequenceScore(compactQuery, candidate, 0, candidate.length, true) + 4)
}

/**
 * Finds every case-insensitive occurrence of `query` in `text`, for the find bar.
 * @param {string} text
 * @param {string} query
 * @returns {[number, number][]} start and end offsets into `text`
 */
export function findTextMatches(text, query) {
  const normalizedQuery = query.toLocaleLowerCase()
  if (normalizedQuery.length === 0) return []
  let normalizedText = text.toLocaleLowerCase()
  // Some characters lowercase to more code units, such as 'İ' to 'i' and a
  // combining dot, so offsets in the lowercase text map back per character.
  // The whole text stays the text searched, as lowercasing depends on context
  // (a final 'Σ' becomes 'ς'), and only the lengths come from each character.
  let starts = null
  let ends = null
  if (normalizedText.length !== text.length) {
    starts = []
    ends = []
    let perCharacter = ''
    let offset = 0
    for (const character of text) {
      const lowercase = character.toLocaleLowerCase()
      for (let i = 0; i < lowercase.length; i++) {
        starts.push(offset)
        ends.push(offset + character.length)
      }
      perCharacter += lowercase
      offset += character.length
    }
    // Context never changes a lowercase length, but if it did, the offsets
    // would only fit the text lowercased per character
    if (perCharacter.length !== normalizedText.length) normalizedText = perCharacter
  }
  const matches = []
  let index = normalizedText.indexOf(normalizedQuery)
  while (index !== -1) {
    const end = index + normalizedQuery.length
    matches.push(starts ? [starts[index], ends[end - 1]] : [index, end])
    index = normalizedText.indexOf(normalizedQuery, end)
  }
  return matches
}
