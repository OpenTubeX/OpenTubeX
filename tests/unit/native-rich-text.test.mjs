import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/native-core.mjs'

import { loadModules } from '../helpers/load-module.mjs'

const { postText } = await import('../../src/nativeCore/format/richText.js')
const { htmlToSpans } = await import('../../src/nativeCore/watch/richText.js')

test('descriptions keep their text, styles, links and lines', () => {
  assert.deepEqual(htmlToSpans('Tom &amp; Ana<br><b>bold <i>both</i></b> <a href="/watch?v=abcdefghijk">a video</a>'), [
    { text: 'Tom & Ana\n' },
    { text: 'bold ', bold: true },
    { text: 'both', bold: true, italic: true },
    { text: ' ' },
    { text: 'a video', link: 'https://www.youtube.com/watch?v=abcdefghijk' },
  ])
  assert.deepEqual(htmlToSpans('<p>one</p><p>two</p>'), [{ text: 'one\ntwo' }])
  assert.equal(htmlToSpans('a < b and 1 > 0').map(span => span.text).join(''), 'a < b and 1 > 0')
})

test('timestamps seek, but not those in the title of a linked video', () => {
  assert.deepEqual(htmlToSpans('Start 1:02:03, then 04:05', { timestamps: true }), [
    { text: 'Start ' },
    { text: '1:02:03', timeSeconds: 3723 },
    { text: ', then ' },
    { text: '04:05', timeSeconds: 245 },
  ])
  assert.deepEqual(htmlToSpans('<a href="https://www.youtube.com/watch?v=abcdefghijk&t=62">1:02</a>', { timestamps: true }), [
    { text: '1:02', timeSeconds: 62 },
  ])
  assert.deepEqual(htmlToSpans('<a href="https://youtu.be/abcdefghijk" data-link-icon="youtube">Race in 9:58</a>', { timestamps: true }), [
    { text: 'Race in 9:58', link: 'https://youtu.be/abcdefghijk', icon: 'youtube' },
  ])
})

test('remote HTML cannot run code or load anything but images over HTTPS', () => {
  const spans = htmlToSpans(
    '<script>steal()</script><style>p{}</style><a href="javascript:steal()">click</a>' +
    '<a href="intent://x#Intent;end">open</a><iframe src="https://example.com"></iframe>' +
    '<img src="http://example.com/a.png" alt="plain"><img src="https://example.com/b.png" alt="smile" width="24" onerror="steal()">')
  assert.deepEqual(spans, [
    { text: 'clickopenplain' },
    { text: 'smile', image: { url: 'https://example.com/b.png', alt: 'smile', size: 24 } },
  ])
})

test('a search marks its matches across styles', () => {
  assert.deepEqual(htmlToSpans('Zoo, <b>zoo</b>keeper', { highlight: 'zoo' }), [
    { text: 'Zoo', marked: true },
    { text: ', ' },
    { text: 'zoo', bold: true, marked: true },
    { text: 'keeper' },
  ])
})

test('links in posts lead to YouTube, as Invidious writes them, and never to other apps', () => {
  const links = html => postText(html).spans.map(({ link }) => link)
  assert.deepEqual(links('<a href="#/watch?v=abcdefghijk">video</a> <a href="#/channel/UC1">channel</a> <a href="https://example.com/">site</a>'), [
    'https://www.youtube.com/watch?v=abcdefghijk', 'https://www.youtube.com/channel/UC1', 'https://example.com/',
  ])
  assert.deepEqual(links('<a href="market://details?id=x">app</a> <a href="javascript:alert(1)">code</a>'), [])
})

test('an automatic translation that waited its turn keeps the language it was asked for', async () => {
  let language = 'de'
  let translate
  const { promise: queued, resolve } = Promise.withResolvers()
  const [{ translationOf, wantTranslation }] = await loadModules(['src/nativeCore/format/translations.js'], {
    store: { getters: { getEnablePostTranslations: true, getAutoTranslatePosts: true } },
    locale: () => language,
    t: key => key,
    shouldOfferCommentTranslation: async () => true,
    queueAutomaticTranslation: (_isWanted, start) => {
      translate = start
      resolve()
    },
  }, { modules: { 'src/renderer/helpers/translation/index.js': { translateDescriptionText: async (text, target) => `${text} in ${target}` } } })
  wantTranslation('post', 'Hello')
  await queued
  language = 'fr'
  await translate()
  language = 'de'
  assert.equal(translationOf('post', 'Hello').text, 'Hello in de')
})
