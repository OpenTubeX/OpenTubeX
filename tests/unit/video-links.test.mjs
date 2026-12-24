import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compileFunction } from 'node:vm'
import { importWithStubs, sourceUrl } from '../helpers/module-stubs.mjs'

// The real URL parser, without the store and router that the rest of utils.js loads.
const utils = readFileSync('src/renderer/helpers/utils.js', 'utf8')
const start = utils.indexOf('export function getVideoParamsFromUrl(')
const end = utils.indexOf('\n}\n', start) + 2
assert.ok(start >= 0 && end > start, 'Update the harness after changing getVideoParamsFromUrl')
const getVideoParamsFromUrl = compileFunction(`${utils.slice(start, end).replace('export function', 'function')}\nreturn getVideoParamsFromUrl`)()

const [{ extractLinkedVideoIds }] = await importWithStubs([sourceUrl('src/renderer/helpers/videoLinks.js')], {
  [sourceUrl('src/renderer/helpers/utils.js')]: { getVideoParamsFromUrl },
})

test('finds each linked video once in pasted text, also in links whose line breaks were dropped', () => {
  const text = 'Watch these: https://youtu.be/AAAAAAAAAAA, (https://www.youtube.com/watch?v=BBBBBBBBBBB&t=10s) ' +
    'https://example.com/page https://www.youtube.com/@channel https://youtu.be/AAAAAAAAAAA?si=share ' +
    'https://www.youtube.com/shorts/CCCCCCCCCCChttps://m.youtube.com/watch?v=DDDDDDDDDDD.'

  assert.deepEqual(extractLinkedVideoIds(text), ['AAAAAAAAAAA', 'BBBBBBBBBBB', 'CCCCCCCCCCC', 'DDDDDDDDDDD'])
})
