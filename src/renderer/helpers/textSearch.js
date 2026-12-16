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
  return (NON_ASCII.test(lowercase) ? foldLatinLetters(lowercase.normalize('NFKD').replaceAll(/\p{Mark}/gu, '')) : lowercase)
    .replaceAll(/\s+/g, ' ')
    .trim()
}

const NON_ASCII = /[^\0-\x7f]/

// Latin letters that have no decomposition but are commonly typed without
// their stroke or as two letters, such as "strasse" for "straße". Turkish
// dotless ı stays a letter of its own, which Turkish lowercasing produces.
const LATIN_LETTER_FOLDS = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ħ: 'h', ŧ: 't' }
const FOLDED_LATIN_LETTER = /[ßæœøłđðþħŧ]/g

/**
 * @param {string} value lowercase text without marks
 * @returns {string}
 */
export function foldLatinLetters(value) {
  return value.replaceAll(FOLDED_LATIN_LETTER, letter => LATIN_LETTER_FOLDS[letter])
}

// Rows reused by every comparison, as searches compare hundreds of thousands of words
let rowBuffers = [new Int32Array(64), new Int32Array(64), new Int32Array(64)]

/**
 * The edit distance between `first` and `second.slice(start, end)`, or
 * Infinity once it exceeds `maximum`.
 */
function editDistance(first, second, start, end, maximum) {
  let firstStart = 0
  let firstEnd = first.length
  let secondStart = start
  let secondEnd = end
  // Matching boundary characters never increase optimal Damerau-Levenshtein distance.
  while (firstStart < firstEnd && secondStart < secondEnd &&
      first.charCodeAt(firstStart) === second.charCodeAt(secondStart)) {
    firstStart++
    secondStart++
  }
  while (firstEnd > firstStart && secondEnd > secondStart &&
      first.charCodeAt(firstEnd - 1) === second.charCodeAt(secondEnd - 1)) {
    firstEnd--
    secondEnd--
  }
  const firstLen = firstEnd - firstStart
  const length = secondEnd - secondStart
  if (firstLen === 0) return length <= maximum ? length : Infinity
  if (length === 0) return firstLen <= maximum ? firstLen : Infinity
  // Fast paths for single substitution or adjacent transposition
  if (firstLen === 1 && length === 1) return 1
  if (firstLen === 2 && length === 2 &&
      first.charCodeAt(firstStart) === second.charCodeAt(secondStart + 1) &&
      first.charCodeAt(firstStart + 1) === second.charCodeAt(secondStart)) {
    return 1
  }
  const inf = maximum + 1
  if (rowBuffers[0].length < length + 2) {
    const size = Math.max(length + 2, rowBuffers[0].length * 2)
    rowBuffers = [new Int32Array(size), new Int32Array(size), new Int32Array(size)]
  }
  // A match can never leave the diagonal band allowed by the edit budget.
  // Three rows retain adjacent transpositions without a full quadratic matrix.
  let [previousPrevious, previous, current] = rowBuffers
  previousPrevious.fill(inf, 0, length + 2)
  for (let column = 0; column <= length; column++) previous[column] = column
  current.fill(inf, 0, length + 2)
  for (let row = 1; row <= firstLen; row++) {
    const bandStart = Math.max(1, row - maximum)
    const bandEnd = Math.min(length, row + maximum)
    const character = first.charCodeAt(firstStart + row - 1)
    const border = bandStart === 1 ? row : inf
    current[bandStart - 1] = border
    let minimum = border
    for (let column = bandStart; column <= bandEnd; column++) {
      const sc = second.charCodeAt(secondStart + column - 1)
      let best = previous[column] + 1
      const ins = current[column - 1] + 1
      if (ins < best) best = ins
      const sub = previous[column - 1] + (character === sc ? 0 : 1)
      if (sub < best) best = sub
      if (
        row > 1 &&
        column > 1 &&
        character === second.charCodeAt(secondStart + column - 2) &&
        first.charCodeAt(firstStart + row - 2) === sc
      ) {
        const trans = previousPrevious[column - 2] + 1
        if (trans < best) best = trans
      }
      current[column] = best
      if (best < minimum) minimum = best
    }
    if (minimum > maximum) return Infinity
    current[bandEnd + 1] = inf
    const spare = previousPrevious
    previousPrevious = previous
    previous = current
    current = spare
  }

  return previous[length] <= maximum ? previous[length] : Infinity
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
 * Fast bitwise lower-bound check: returns true if `mask` is definitely missing
 * more than `maxMissing` distinct characters from `queryMask` (maxMissing in 0..2).
 * @param {number} queryMask
 * @param {number} mask
 * @param {number} maxMissing
 */
function exceedsMissingBitBound(queryMask, mask, maxMissing) {
  const diff = queryMask & ~mask
  if (diff === 0) return false
  if (maxMissing === 0) return true
  const withoutOne = diff & (diff - 1)
  if (withoutOne === 0) return false
  if (maxMissing === 1) return true
  return (withoutOne & (withoutOne - 1)) !== 0
}

/**
 * Boolean fast path for `Number.isFinite(fuzzyTextScore(query, candidate, candidateMask))`
 * when callers already verified `!candidate.includes(query)` and only need match/no-match.
 * Early-exits on the first matching word and uses precomputed `queryMask` bit-bounds.
 * @param {string} query
 * @param {string} candidate
 * @param {number} [candidateMask]
 * @param {number} [queryMask]
 * @param {number} [compactQueryMask]
 * @param {string} [compactQuery]
 * @returns {boolean}
 */
export function hasFuzzyTextMatch(
  query,
  candidate,
  candidateMask,
  queryMask = textCharacterMask(query),
  compactQueryMask = undefined,
  compactQuery = undefined
) {
  if (query.length < 3) return false
  candidateMask ??= textCharacterMask(candidate)
  const edits = allowedEdits(query)
  if (!exceedsMissingBitBound(queryMask, candidateMask, edits)) {
    const missing = (queryMask & ~candidateMask) === 0 ? 0 : missingCharacters(query, candidateMask, false)
    if (missing <= edits) {
      for (let start = 0; start <= candidate.length;) {
        let end = candidate.indexOf(' ', start)
        if (end === -1) end = candidate.length
        const length = end - start
        const diff = Math.abs(query.length - length)
        if (diff <= edits) {
          const wordMask = textCharacterMask(candidate, start, end)
          if (!exceedsMissingBitBound(queryMask, wordMask, edits) &&
              ((queryMask & ~wordMask) === 0 || missingCharacters(query, wordMask, false) <= edits)) {
            if (edits > 0 && editDistance(query, candidate, start, end, edits) <= edits) return true
            if (Number.isFinite(subsequenceScore(query, candidate, start, end, false))) return true
          }
        } else if (missing === 0 && length >= query.length) {
          const wordMask = textCharacterMask(candidate, start, end)
          if ((queryMask & ~wordMask) === 0 && Number.isFinite(subsequenceScore(query, candidate, start, end, false))) {
            return true
          }
        }
        start = end + 1
      }
    }
  }

  const effectiveCompactQuery = compactQuery ?? (query.includes(' ') ? query.replaceAll(' ', '') : query)
  const effectiveCompactMask = compactQueryMask ?? (effectiveCompactQuery === query ? queryMask : textCharacterMask(effectiveCompactQuery))
  if ((effectiveCompactMask & ~candidateMask) !== 0) return false
  return Number.isFinite(subsequenceScore(effectiveCompactQuery, candidate, 0, candidate.length, true))
}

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
  const queryMask = textCharacterMask(query)
  if (!exceedsMissingBitBound(queryMask, candidateMask, edits)) {
    const missing = (queryMask & ~candidateMask) === 0 ? 0 : missingCharacters(query, candidateMask, false)
    if (missing <= edits) {
      for (let start = 0, index = 0; start <= candidate.length; index++) {
        let end = candidate.indexOf(' ', start)
        if (end === -1) end = candidate.length
        const length = end - start
        if (Math.abs(query.length - length) <= edits) {
          const wordMask = textCharacterMask(candidate, start, end)
          if (!exceedsMissingBitBound(queryMask, wordMask, edits) &&
              ((queryMask & ~wordMask) === 0 || missingCharacters(query, wordMask, false) <= edits)) {
            bestScore = Math.min(bestScore, wordScore(query, candidate, start, end) + index / 100)
          }
        } else if (missing === 0 && length >= query.length) {
          bestScore = Math.min(bestScore, wordScore(query, candidate, start, end) + index / 100)
        }
        start = end + 1
      }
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
