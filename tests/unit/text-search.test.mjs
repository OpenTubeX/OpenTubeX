import assert from 'node:assert/strict'
import test from 'node:test'

import { findSubsequenceIndexes, findTextMatches, fuzzyTextScore, fuzzyWordScore, normalizeSearchText } from '../../src/renderer/helpers/textSearch.js'

test('fast search normalization preserves Unicode casing across locales', () => {
  const locales = ['en-US', 'de-DE', 'tr']
  const samples = ['  Résumé  VIDÉO ', 'Straße ÜBER GROẞARTIG', 'ΟΣ ΟΣΟΣ ΣΑΣ', 'I İ ı i', 'I\u0301 J\u0300', 'K ﬃ ÅÄÖ', '日本語の字幕 😀']
  for (const locale of locales) {
    for (const text of samples) {
      const expected = text.toLocaleLowerCase(locale).normalize('NFKD').replaceAll(/\p{Mark}/gu, '')
        .replaceAll('ß', 'ss').replaceAll('ı', 'i').replaceAll(/\s+/g, ' ').trim()
      assert.equal(normalizeSearchText(text, locale), expected, `${locale}: ${text}`)
    }
  }
  // Letters without a decomposition match how they are commonly typed in ASCII
  assert.equal(normalizeSearchText('Straße Øresund Łódź Æsir Þór', 'en-US'), 'strasse oresund lodz aesir thor')
})

function referenceDistance (first, second) {
  const rows = Array.from({ length: first.length + 1 }, (_, row) => Array(second.length + 1).fill(row))
  for (let column = 0; column <= second.length; column++) rows[0][column] = column
  for (let row = 1; row <= first.length; row++) {
    for (let column = 1; column <= second.length; column++) {
      rows[row][column] = Math.min(
        rows[row - 1][column] + 1,
        rows[row][column - 1] + 1,
        rows[row - 1][column - 1] + Number(first[row - 1] !== second[column - 1])
      )
      if (row > 1 && column > 1 && first[row - 1] === second[column - 2] && first[row - 2] === second[column - 1]) {
        rows[row][column] = Math.min(rows[row][column], rows[row - 2][column - 2] + 1)
      }
    }
  }
  return rows[first.length][second.length]
}

function referenceScore (query, candidate) {
  const allowedEdits = query.length >= 7 ? 2 : query.length >= 4 ? 1 : 0
  if (allowedEdits > 0 && Math.abs(query.length - candidate.length) <= allowedEdits) {
    const distance = referenceDistance(query, candidate)
    if (distance <= allowedEdits) return 8 + distance * 2 + Math.abs(query.length - candidate.length) / 4
  }
  return referenceSubsequenceScore(query, candidate)
}

function referenceSubsequenceScore (query, candidate) {
  const indexes = findSubsequenceIndexes(query, candidate)
  if (!indexes) return Infinity
  const gaps = indexes.slice(1).reduce((sum, index, position) => sum + index - indexes[position] - 1, 0)
  return 12 + indexes[0] / 4 + gaps
}

test('fuzzy scoring preserves substitutions, insertions, deletions, adjacent swaps and subsequences', () => {
  const words = ['', 'a', 'abc', 'abcd', 'abdc', 'acbd', 'acb', 'cabd', 'abcdefg', 'abcedfg', 'bacdefg', 'abdefg', 'aabcdefg', 'abxdeyg', 'axbyczd', 'übertragung', 'ubetragung', '日本語の字幕', '日本語字幕', '😀abcdefg', 'abcdef😀g']
  for (const query of words) {
    for (const candidate of words) {
      assert.equal(fuzzyWordScore(query, candidate), referenceScore(query, candidate), `${query} / ${candidate}`)
    }
  }
  let seed = 123
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
  for (let sample = 0; sample < 2000; sample++) {
    const word = () => Array.from({ length: 3 + Math.floor(random() * 10) }, () => 'abcd'[Math.floor(random() * 4)]).join('')
    const query = word()
    let candidate = word()
    if (sample % 2 === 0) {
      const characters = [...query]
      for (let edit = 0; edit < 1 + sample % 3; edit++) {
        const index = Math.floor(random() * characters.length)
        const operation = Math.floor(random() * 4)
        if (operation === 0) characters.splice(index, 0, 'abcd'[Math.floor(random() * 4)])
        if (operation === 1) characters.splice(index, 1)
        if (operation === 2) characters[index] = 'abcd'[Math.floor(random() * 4)]
        if (operation === 3 && index + 1 < characters.length) {
          [characters[index], characters[index + 1]] = [characters[index + 1], characters[index]]
        }
      }
      candidate = characters.join('')
    }
    assert.equal(fuzzyWordScore(query, candidate), referenceScore(query, candidate), `${query} / ${candidate}`)
  }
})

// The straightforward form of fuzzyTextScore, which scores every word and the text without its spaces
function referenceTextScore (query, candidate) {
  if (candidate === query) return 0
  if (candidate.startsWith(query)) return 1 + (candidate.length - query.length) / 100
  const words = candidate.split(' ')
  let best = Infinity
  for (const [index, word] of words.entries()) {
    if (word === query) return 2 + index / 100
    if (word.startsWith(query)) best = Math.min(best, 3 + index / 100)
  }
  if (candidate.includes(query)) best = Math.min(best, 4 + candidate.indexOf(query) / 100)
  for (const [index, word] of words.entries()) best = Math.min(best, referenceScore(query, word) + index / 100)
  return Math.min(best, referenceSubsequenceScore(query.replaceAll(' ', ''), candidate.replaceAll(' ', '')) + 4)
}

test('text scoring finds the best of exact, word, edit and subsequence matches', () => {
  // Only the text without its spaces matches a query with more spaces than edits
  assert.equal(fuzzyTextScore('a b c d', 'abcd'), 16)
  assert.equal(referenceTextScore('a b c d', 'abcd'), 16)
  let seed = 321
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
  // Few characters, so that every kind of match occurs, including ones only the whole text has
  const text = length => Array.from({ length }, () => 'abcd  ü😀'[Math.floor(random() * 9)]).join('')
  for (let sample = 0; sample < 20000; sample++) {
    const candidate = text(Math.floor(random() * 24))
    const start = Math.floor(random() * candidate.length)
    const query = sample % 3 === 0 ? text(1 + Math.floor(random() * 9)) : candidate.slice(start, start + 1 + Math.floor(random() * 9))
    assert.equal(fuzzyTextScore(query, candidate), referenceTextScore(query, candidate), `${query} / ${candidate}`)
  }
})

test('rejecting a long unrelated word does not compare every pair of characters', () => {
  const text = 'x'.repeat(256)
  let characterReads = 0
  const query = new Proxy(Object(text), {
    get (target, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) characterReads++
      if (key === 'charCodeAt') {
        return index => {
          characterReads++
          return text.charCodeAt(index)
        }
      }
      return Reflect.get(target, key)
    },
  })
  assert.equal(fuzzyWordScore(query, 'y'.repeat(256)), Infinity)
  assert.ok(characterReads < 4096, `fuzzy matching read ${characterReads} characters for a 256-character word`)
})

test('find bar matches keep their offsets in text whose lowercase is longer', () => {
  // 'İ' lowercases to 'i' and a combining dot, two code units for one.
  const text = 'İx İX'
  assert.deepEqual(findTextMatches(text, 'x'), [[1, 2], [4, 5]])
  assert.deepEqual(findTextMatches(text, 'İX').map(([start, end]) => text.slice(start, end)), ['İx', 'İX'])
  // Lowercasing keeps its context in such text: a final 'Σ' still becomes 'ς'
  assert.deepEqual(findTextMatches('ΟΣ İ', 'ος'), [[0, 2]])
})
