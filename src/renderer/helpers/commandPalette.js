import { normalizeSearchText as normalizeCommandText, foldLatinLetters, fuzzyTextScore, fuzzyWordScore, findSubsequenceIndexes } from './textSearch.js'

export { normalizeCommandText }

export const OPEN_COMMAND_PALETTE_EVENT = 'opentubex:open-command-palette'

/**
 * Keeps keyboard-specific commands available on desktop and on Android when
 * Android reports a physical keyboard.
 * @param {{isCapacitor: boolean, hardwareKeyboardAttached: boolean}} context
 * @returns {boolean}
 */
export function shouldShowKeyboardShortcutCommand({ isCapacitor, hardwareKeyboardAttached }) {
  return !isCapacitor || hardwareKeyboardAttached
}

/**
 * Scores a normalized query, lower being better: the query as a whole, or
 * otherwise each of its words, each matching any field.
 * @param {string} query
 * @param {string[] | null} tokens the words of a query with several
 * @param {(token: string) => number} bestFieldScore
 * @returns {number}
 */
export function scoreQuery(query, tokens, bestFieldScore) {
  let score = bestFieldScore(query)
  if (Number.isFinite(score) || tokens === null) return score
  score = 24
  for (const token of tokens) {
    const tokenScore = bestFieldScore(token)
    if (!Number.isFinite(tokenScore)) return Number.POSITIVE_INFINITY
    score += tokenScore
  }
  return score
}

/** @param {string} query normalized */
export function queryTokens(query) {
  return query.includes(' ') ? query.split(' ') : null
}

// Field weights, added to the score of a match in the field
export const ALIAS_WEIGHT = 3
export const GROUP_WEIGHT = 6
// Search-only commands, such as local videos, rank after direct actions
export const SEARCH_ONLY_PENALTY = 20
// Broad queries match much of a large library; the palette lists the best ones
// of each group, so a large history doesn't crowd out subscribed channels
export const MAX_VIDEO_MATCHES = 50

/**
 * Text that repeats across many commands, such as groups, sources and
 * channels, normalized and scored once per search. Bounded so unique text
 * cannot retain the whole library.
 * @param {string} locale
 */
export function createSharedTextScorer(locale) {
  const normalizedText = new Map()
  const scoresByToken = new Map()
  return {
    normalize(text) {
      let normalized = normalizedText.get(text)
      if (normalized === undefined) {
        normalized = normalizeCommandText(text, locale)
        if (normalizedText.size < 10000) normalizedText.set(text, normalized)
      }
      return normalized
    },
    score(token, candidate) {
      let scores = scoresByToken.get(token)
      if (!scores) {
        scores = new Map()
        scoresByToken.set(token, scores)
      }
      let score = scores.get(candidate)
      if (score === undefined) {
        score = fuzzyTextScore(token, candidate)
        if (scores.size < 10000) scores.set(candidate, score)
      }
      return score
    },
  }
}

function scoreCommand(query, tokens, command, shared) {
  const fields = [
    { value: command.label, weight: 0 },
    ...(command.aliases ?? []).map(alias => ({
      value: alias,
      weight: ALIAS_WEIGHT,
    })),
    { value: command.group, weight: GROUP_WEIGHT },
  ]

  const score = scoreQuery(query, tokens, token => {
    let best = Number.POSITIVE_INFINITY
    for (const field of fields) {
      // A field cannot beat its minimum weight; avoid fuzzy work once a
      // better label match has already won.
      if (field.weight < best) {
        field.normalized ??= shared.normalize(field.value)
        best = Math.min(best, shared.score(token, field.normalized) + field.weight)
      }
    }
    return best
  })
  return score + (command.searchOnly ? SEARCH_ONLY_PENALTY : 0)
}

/**
 * Fuzzy matches command labels, aliases, and groups. The original registry
 * order breaks score ties, so broad searches stay predictable as commands
 * update around the active tab.
 * @param {Array<{id: string, label: string, group: string, aliases?: string[]}>} commands
 * @param {string} query
 * @param {string} locale
 * @returns {Array<object>}
 */
export function filterCommandPaletteCommands(commands, query, locale) {
  const normalizedQuery = normalizeCommandText(query, locale)
  if (normalizedQuery === '') return Array.isArray(commands) ? commands : []

  const tokens = queryTokens(normalizedQuery)
  const shared = createSharedTextScorer(locale)
  const scored = []
  /** @type {Map<string, { command: object, index: number, score: number }[]>} */
  const videosByGroup = new Map()
  let index = 0
  for (const command of commands) {
    const score = scoreCommand(normalizedQuery, tokens, command, shared)
    const match = { command, index: index++, score }
    if (!Number.isFinite(score)) continue
    if (command.localVideo) {
      let videos = videosByGroup.get(command.group)
      if (!videos) videosByGroup.set(command.group, videos = [])
      insertMatch(videos, match, MAX_VIDEO_MATCHES)
    } else {
      scored.push(match)
    }
  }
  return scored.concat(...videosByGroup.values())
    .sort(compareMatches)
    .map(({ command }) => command)
}

/**
 * Keeps only the best matches while scanning. Sorting and discarding every
 * match at the end would create one large CPU burst.
 * @template {{ score: number, index: number }} T
 * @param {T[]} matches sorted
 * @param {T} match
 * @param {number} limit
 */
export function insertMatch(matches, match, limit) {
  if (matches.length >= limit && compareMatches(match, matches.at(-1)) >= 0) return
  let start = 0
  let end = matches.length
  while (start < end) {
    const middle = (start + end) >>> 1
    if (compareMatches(match, matches[middle]) < 0) end = middle
    else start = middle + 1
  }
  matches.splice(start, 0, match)
  if (matches.length > limit) matches.pop()
}

export function compareMatches(first, second) {
  return first.score - second.score || first.index - second.index
}

function normalizedCharacterMap(value, locale) {
  const characters = Array.from(value)
  let candidate = ''
  const originalIndexes = []
  for (let index = 0; index < characters.length; index++) {
    // Matches normalizeCommandText for each character
    const normalized = foldLatinLetters(characters[index]
      .toLocaleLowerCase(locale)
      .normalize('NFKD')
      .replaceAll(/\p{Mark}/gu, ''))
    candidate += normalized
    for (let offset = 0; offset < normalized.length; offset++) {
      originalIndexes.push(index)
    }
  }
  return { characters, candidate, originalIndexes }
}

function tokenHighlightIndexes(token, candidate) {
  const exactIndex = candidate.indexOf(token)
  if (exactIndex !== -1) {
    return Array.from({ length: token.length }, (_, index) => exactIndex + index)
  }

  let bestMatch = null
  for (const match of candidate.matchAll(/\S+/gu)) {
    const word = match[0]
    const score = fuzzyWordScore(token, word)
    if (!Number.isFinite(score) || (bestMatch && bestMatch.score <= score)) continue

    const subsequenceIndexes = findSubsequenceIndexes(token, word)
    bestMatch = {
      score,
      indexes: subsequenceIndexes
        ? subsequenceIndexes.map(index => match.index + index)
        : Array.from({ length: word.length }, (_, index) => match.index + index),
    }
  }
  if (bestMatch) return bestMatch.indexes

  let compactCandidate = ''
  const compactCandidateIndexes = []
  for (let index = 0; index < candidate.length; index++) {
    if (/\s/u.test(candidate[index])) continue
    compactCandidate += candidate[index]
    compactCandidateIndexes.push(index)
  }
  return findSubsequenceIndexes(token, compactCandidate)
    ?.map(index => compactCandidateIndexes[index]) ?? []
}

/**
 * Splits visible command text into plain and highlighted fuzzy-match segments.
 * @param {string} value
 * @param {string} query
 * @param {string} locale
 * @returns {Array<{text: string, highlighted: boolean}>}
 */
export function highlightCommandText(value, query, locale) {
  const normalizedQuery = normalizeCommandText(query, locale)
  if (normalizedQuery === '') return [{ text: value, highlighted: false }]
  const { characters, candidate, originalIndexes } = normalizedCharacterMap(value, locale)

  const highlightedIndexes = new Set()
  for (const token of normalizedQuery.split(' ')) {
    for (const index of tokenHighlightIndexes(token, candidate)) {
      highlightedIndexes.add(originalIndexes[index])
    }
  }

  const segments = []
  for (let index = 0; index < characters.length; index++) {
    const highlighted = highlightedIndexes.has(index)
    const lastSegment = segments.at(-1)
    if (lastSegment?.highlighted === highlighted) {
      lastSegment.text += characters[index]
    } else {
      segments.push({ text: characters[index], highlighted })
    }
  }
  return segments
}

/**
 * Builds a synthetic key event for existing renderer shortcut handlers. This
 * lets palette commands invoke the same player action code as the keyboard.
 * @param {string} shortcut
 * @returns {KeyboardEventInit}
 */
export function keyboardEventInitFromShortcut(shortcut) {
  const parts = shortcut.toLowerCase().split('+')
  let key = parts.pop() ?? ''

  const implicitShiftKeys = new Set(['!', '"', '#', '$', '%', '&', "'", '(', ')', '*', '+', 'plus', ':', '<', '>', '?', '@', '^', '_', '{', '|', '}'])
  const keyValues = {
    arrowdown: 'ArrowDown',
    arrowleft: 'ArrowLeft',
    arrowright: 'ArrowRight',
    arrowup: 'ArrowUp',
    end: 'End',
    home: 'Home',
    minus: '-',
    plus: '+',
    space: ' ',
  }
  key = keyValues[key] ?? key

  const usesPortableControl = parts.includes('ctrl')
  const usesPhysicalControl = parts.includes('control')

  return {
    key,
    code: key.length === 1 && /[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : '',
    bubbles: true,
    cancelable: true,
    ctrlKey: usesPhysicalControl || (usesPortableControl && process.platform !== 'darwin'),
    metaKey: parts.includes('cmd') || (usesPortableControl && process.platform === 'darwin'),
    altKey: parts.includes('alt') || parts.includes('option'),
    shiftKey: parts.includes('shift') || implicitShiftKeys.has(key.toLowerCase()),
  }
}
