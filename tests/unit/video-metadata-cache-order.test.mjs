import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import { createDefaultSettings } from '../../src/settingsDefaults.js'

const documents = []
globalThis.__videoMetadataDocuments = documents
const settings = {}
globalThis.__settings = settings
globalThis.__settingDefaults = createDefaultSettings({ supportsLocalApi: true, isElectron: true })
/** @type {Record<string, string | number>} oEmbed titles by video ID, or the HTTP status to answer with */
const oembedTitles = {}
const oembedRequests = []
globalThis.__oembedFetch = async (url) => {
  const videoId = new URL(new URL(url).searchParams.get('url')).searchParams.get('v')
  oembedRequests.push(videoId)
  const answer = oembedTitles[videoId]
  if (answer === undefined) throw new TypeError('Failed to fetch')
  return typeof answer === 'number'
    ? new Response('{}', { status: answer })
    : Response.json({ title: answer })
}

const matches = (doc, query) => Object.entries(query).every(([key, value]) =>
  value?.$in !== undefined
    ? value.$in.includes(doc[key])
    : value?.$exists === undefined ? doc[key] === value : (key in doc) === value.$exists)

// An in-memory stand-in for the datastore, with the calls the cache makes.
const datastoreModule = `
const documents = globalThis.__videoMetadataDocuments
const matches = ${matches}
let nextId = 0
export const settings = { findOneAsync: async ({ _id }) => _id in globalThis.__settings ? { value: globalThis.__settings[_id] } : null }
const find = query => documents.filter(doc => matches(doc, query)).map(doc => structuredClone(doc))
export const videoMetadataCache = {
  findAsync: query => Object.assign(Promise.resolve(find(query)), {
    sort: ({ cachedAt }) => Promise.resolve(find(query).sort((a, b) => (a.cachedAt - b.cachedAt) * cachedAt))
  }),
  findOneAsync: async query => find(query)[0] ?? null,
  insertAsync: async doc => { const stored = { _id: String(nextId++), ...doc }; documents.push(stored); return { ...stored } },
  updateAsync: async ({ _id }, { $set }) => { Object.assign(documents.find(doc => doc._id === _id), $set); return 1 },
  replaceManyAsync: async docs => {
    for (const doc of docs) {
      const index = documents.findIndex(stored => stored._id === doc._id)
      documents.splice(index === -1 ? documents.length : index, 1, structuredClone(doc))
    }
  }
}`
const stubs = {
  electron: 'export const app = {}, BrowserWindow = {}, ipcMain = {}, net = { fetch: (...args) => globalThis.__oembedFetch(...args) }, session = {}',
  '../datastores': datastoreModule,
  '../datastores/sqliteNode': 'export const desktopDatastorePaths = {}',
  './castMediaServer': 'export const fetchCastMedia = null, resolveCastMediaAddresses = null',
  './utils': 'export const isNonPublicNetworkAddress = null, isOpenTubeXUrl = null',
  './ipc': 'export const handleTrusted = null, sendToAppWindows = null',
  './settings': 'export const readSetting = async id => id in globalThis.__settings ? globalThis.__settings[id] : globalThis.__settingDefaults[id]'
}

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.endsWith('/src/main/videoMetadataCache.js') && specifier in stubs) {
      return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(stubs[specifier])}` }
    }
    if (specifier.startsWith('.') && !specifier.endsWith('.js') && !specifier.endsWith('.mjs')) {
      return nextResolve(`${specifier}.js`, context)
    }
    return nextResolve(specifier, context)
  }
})
const { recordFeedVideoTitles, recordOriginalFeedTitles, recordSubscriptionFeedTitles, updateVideoMetadataCache } = await import('../../src/main/videoMetadataCache.js')
hooks.deregister()

test('a late older observation does not replace metadata that a newer one confirmed', async () => {
  const observe = (title, observedAt) => updateVideoMetadataCache({
    videoId: 'video000001', title, description: '', thumbnailUrl: '', thumbnail: null, observedAt
  })

  await observe('Title A', 1000)
  await observe('Title A', 3000)
  // Another tab fetched an older title and finished last.
  await observe('Title B', 2000)
  assert.deepEqual(documents.map(doc => doc.title), ['Title A'])

  const history = await observe('Title B', 4000)
  assert.deepEqual(history.revisions.map(revision => revision.title), ['Title A', 'Title B'],
    'a genuinely newer change is still recorded')
})

test('saves the original title and description instead of the translation the watch page showed', async () => {
  const observe = (texts, observedAt) => updateVideoMetadataCache({
    videoId: 'video000002', thumbnailUrl: '', thumbnail: null, observedAt, ...texts
  })

  // Saved before the history kept the original texts.
  documents.push(
    { _id: 'translated-1', videoId: 'video000002', title: 'Translated title', description: 'Translated description', thumbnailUrl: '', thumbnail: null, cachedAt: 1000, hasThumbnailChange: true },
    { _id: 'translated-2', videoId: 'video000002', title: 'Translated renamed title', description: 'Translated description', thumbnailUrl: '', thumbnail: null, cachedAt: 2000, hasThumbnailChange: false }
  )
  const history = await observe({
    title: 'Original renamed title',
    description: 'Original description',
    localizedTitle: 'Translated renamed title',
    localizedDescriptionHtml: 'Translated description'
  }, 3000)

  assert.deepEqual(history.revisions.map(({ title, description }) => [title, description]), [
    // A different title's translation stays, as its original is unknown.
    ['Translated title', 'Original description'],
    ['Original renamed title', 'Original description']
  ], 'the saved translations of the current texts become the originals, without a new revision')

  // The creator rewrites the title in another language that YouTube translates the same.
  await observe({ title: 'Hello', description: '', localizedTitle: 'Hello', localizedDescriptionHtml: '' }, 4000)
  const renamed = await observe({ title: 'Hola', description: '', localizedTitle: 'Hello', localizedDescriptionHtml: '' }, 5000)
  assert.deepEqual(renamed.revisions.slice(-2).map(({ title }) => title), ['Hello', 'Hola'],
    'a revision saved with its original texts keeps them')

  // Saved by a page that did not know the original texts.
  await updateVideoMetadataCache({ videoId: 'video000014', title: 'Title', description: 'Translated description', thumbnailUrl: '', thumbnail: null, observedAt: 1000 })
  const translated = await updateVideoMetadataCache({
    videoId: 'video000014',
    title: 'Title',
    description: 'Original description',
    localizedTitle: 'Title',
    localizedDescription: 'Translated description',
    localizedDescriptionHtml: 'Translated description',
    thumbnailUrl: '',
    thumbnail: null,
    observedAt: 2000
  })
  assert.equal(translated, null, 'a saved plain translation becomes the original')

  const observeTranslated = (texts, observedAt) => updateVideoMetadataCache({
    videoId: 'video000015', thumbnailUrl: '', thumbnail: null, observedAt, localizedTitle: texts.title, ...texts
  })
  await updateVideoMetadataCache({ videoId: 'video000015', title: 'Earlier title', description: 'Hello', thumbnailUrl: '', thumbnail: null, observedAt: 1000 })
  await updateVideoMetadataCache({ videoId: 'video000015', title: 'Title', description: 'Hello', thumbnailUrl: '', thumbnail: null, observedAt: 2000 })
  await observeTranslated({ title: 'Title', description: 'Bonjour', localizedDescription: 'Hello', localizedDescriptionHtml: 'Hello' }, 3000)
  // The creator rewrites the description in the language it was translated into.
  const rewritten = await observeTranslated({ title: 'Title', description: 'Hello', localizedDescription: 'Bonjour', localizedDescriptionHtml: 'Bonjour' }, 4000)
  assert.deepEqual(rewritten?.revisions.map(({ description }) => description), ['Bonjour', 'Bonjour', 'Hello'],
    'a replaced translation stays the original')

  const observeLegacy = (videoId, texts, observedAt) => updateVideoMetadataCache({
    videoId, description: '', thumbnailUrl: '', thumbnail: null, observedAt, ...texts
  })
  await observeLegacy('video000009', { title: 'Earlier title' }, 1000)
  await observeLegacy('video000009', { title: 'Translated title' }, 2000)
  await observeLegacy('video000009', { title: 'Original title' }, 3000)
  const repaired = await observeLegacy('video000009', { title: 'Original title', localizedTitle: 'Translated title', localizedDescriptionHtml: '' }, 4000)
  assert.deepEqual(repaired?.revisions.map(({ title }) => title), ['Earlier title', 'Original title', 'Original title'],
    'an earlier title stays in the history when the latest revisions become equal')

  await observeLegacy('video000010', { title: 'Hello' }, 1000)
  await observeLegacy('video000010', { title: 'Hello', localizedTitle: 'Hello', localizedDescriptionHtml: '' }, 2000)
  const confirmed = await observeLegacy('video000010', { title: 'Hola', localizedTitle: 'Hello', localizedDescriptionHtml: '' }, 3000)
  assert.deepEqual(confirmed?.revisions.map(({ title }) => title), ['Hello', 'Hola'],
    'a revision that the original texts confirmed keeps them')

  await observeLegacy('video000011', { title: 'Hello' }, 3000)
  await observeLegacy('video000011', { title: 'Hola', localizedTitle: 'Hello', localizedDescriptionHtml: '' }, 2000)
  assert.deepEqual(documents.filter(doc => doc.videoId === 'video000011').map(({ title }) => title), ['Hello'],
    'a late older observation does not replace saved texts')
})

test('saves descriptions as plain text and keeps renderings saved by earlier versions from looking like edits', async () => {
  const observe = (texts, observedAt) => updateVideoMetadataCache({
    videoId: 'video000012', title: 'Title', thumbnailUrl: '', thumbnail: null, observedAt, ...texts
  })
  const description = 'Original video: https://youtu.be/linked00001\nQ&A <live>'
  const renderedLink = title => `<a href="https://www.youtube.com/watch?v=linked00001" data-link-icon="youtube">${title}</a>`

  // Earlier versions saved the rendering, with the title that YouTube cut off.
  documents.push({
    _id: 'legacy-description',
    videoId: 'video000012',
    title: 'Title',
    description: `Original video: ${renderedLink('Linked video title that YouTube cuts ...')}\nQ&amp;A &lt;live&gt;`,
    thumbnailUrl: '',
    thumbnail: null,
    cachedAt: 1000,
    hasThumbnailChange: true
  })
  const repaired = await observe({
    description,
    descriptionHtml: `Original video: ${renderedLink('Linked video title that YouTube cuts off &amp; the app now shows in full')}\nQ&amp;A &lt;live&gt;`,
    localizedTitle: 'Title',
    localizedDescriptionHtml: ''
  }, 2000)
  assert.equal(repaired, null, 'a changed link title is not an edit of the description')
  assert.deepEqual(documents.filter(doc => doc.videoId === 'video000012').map(doc => [doc.description, doc.plainDescription]),
    [[description, true]], 'the saved rendering becomes the plain text')

  const edited = await observe({ description: `${description}\nNew line`, localizedTitle: 'Title', localizedDescriptionHtml: '' }, 3000)
  assert.deepEqual(edited?.revisions.map(revision => revision.description), [description, `${description}\nNew line`])

  // The Invidious API sent plain text, which can look like a rendering.
  documents.push({ _id: 'legacy-plain', videoId: 'video000013', title: 'Title', description: 'Use <b>bold</b>', thumbnailUrl: '', thumbnail: null, cachedAt: 1000, hasThumbnailChange: true })
  const rewritten = await updateVideoMetadataCache({
    videoId: 'video000013', title: 'Title', description: 'Use bold', descriptionHtml: 'Use bold', thumbnailUrl: '', thumbnail: null, observedAt: 2000
  })
  assert.deepEqual(rewritten?.revisions.map(revision => revision.description), ['Use <b>bold</b>', 'Use bold'],
    'a plain description saved by an earlier version stays')
})

test('saves the original titles of translated subscription feed titles', async () => {
  const feedTitles = () => documents.find(doc => doc._id === 'feed-titles:video000003')?.titles.map(({ title }) => title)
  const observe = (title, observedAt, original = false) =>
    recordFeedVideoTitles([{ videoId: 'video000003', title, observedAt, original }])

  // Saved before the titles were looked up.
  documents.push({ _id: 'feed-titles:video000003', titles: [{ title: 'Translated title', observedAt: 1000 }], observedAt: 1000 })

  oembedTitles.video000003 = 'Original title'
  await observe('Translated title', 2000)
  assert.deepEqual(feedTitles(), ['Original title'], 'the saved translation becomes the original')
  await observe('Translated title', 3000)
  assert.deepEqual(oembedRequests, ['video000003'], 'an unchanged feed title is looked up once')

  delete oembedTitles.video000003
  await observe('Translated renamed title', 4000)
  assert.deepEqual(feedTitles(), ['Original title'], 'a failed lookup saves nothing')
  oembedTitles.video000003 = 'Original renamed title'
  await observe('Translated renamed title', 5000)
  assert.deepEqual(feedTitles(), ['Original title', 'Original renamed title'], 'the next refresh tries again')

  await observe('RSS title', 6000, true)
  assert.deepEqual(feedTitles(), ['Original title', 'Original renamed title', 'RSS title'],
    'RSS titles are originals')
  assert.equal(oembedRequests.length, 3)
  // The translating feed still shows the translation it showed before the rename.
  oembedTitles.video000003 = 'RSS title'
  await observe('Translated renamed title', 7000)
  assert.deepEqual(feedTitles(), ['Original title', 'Original renamed title', 'RSS title'],
    'an original from another feed replaces the one saved for a translation')
  assert.equal(oembedRequests.length, 4)

  // Collaboration feeds refreshed together can show a rename at different times.
  oembedTitles.video000012 = 'Original renamed title'
  await recordFeedVideoTitles([
    { videoId: 'video000012', title: 'Translated title', observedAt: 1000 },
    { videoId: 'video000012', title: 'Translated renamed title', observedAt: 2000 }
  ])
  assert.deepEqual(documents.find(doc => doc._id === 'feed-titles:video000012')?.titles,
    [{ title: 'Original renamed title', observedAt: 2000 }], 'the original is saved for the title it belongs to')
  assert.equal(oembedRequests.length, 5)

  oembedTitles.video000004 = 401
  await recordFeedVideoTitles([{ videoId: 'video000004', title: 'Members-only title', observedAt: 1000 }])
  await recordFeedVideoTitles([{ videoId: 'video000004', title: 'Members-only title', observedAt: 2000 }])
  assert.deepEqual(documents.find(doc => doc._id === 'feed-titles:video000004')?.titles, [],
    'a video without an original title keeps none')
  assert.equal(oembedRequests.length, 6, 'and is not looked up again')
})

test('saves the original titles that feed cards looked up instead of looking them up again', async () => {
  const feedTitles = () => documents.find(doc => doc._id === 'feed-titles:video000005')?.titles
  const requests = oembedRequests.length
  oembedTitles.video000005 = 'Not requested'

  await recordFeedVideoTitles([{ videoId: 'video000005', title: 'Translated title', observedAt: 1000 }], { lookUpTitles: false })
  await recordFeedVideoTitles([{ videoId: 'video000005', title: 'Translated title', observedAt: 2000 }], { lookUpTitles: false })
  assert.deepEqual(feedTitles(), [], 'a translated title waits for its original')

  await recordOriginalFeedTitles([
    { videoId: 'video000005', feedTitle: 'Translated title', title: 'Original title', lookedUpAt: 2500 },
    // A card outside the subscription feeds
    { videoId: 'video000006', feedTitle: 'Search result title', title: 'Original search result title', lookedUpAt: 2500 }
  ])
  assert.deepEqual(feedTitles(), [{ title: 'Original title', observedAt: 1000 }],
    'the original is saved with the time the feed first showed the title')
  assert.equal(documents.some(doc => doc._id === 'feed-titles:video000006'), false)

  await recordOriginalFeedTitles([{ videoId: 'video000005', feedTitle: 'Translated title', title: 'Other title', lookedUpAt: 2500 }])
  await recordFeedVideoTitles([{ videoId: 'video000005', title: 'Translated title', observedAt: 3000 }], { lookUpTitles: false })
  assert.deepEqual(feedTitles().map(({ title }) => title), ['Original title'], 'a resolved title is not replaced')

  // A card can show a refreshed feed before its titles are saved.
  await recordOriginalFeedTitles([{ videoId: 'video000007', feedTitle: 'Translated new title', title: 'Original new title', lookedUpAt: 3500 }])
  await recordFeedVideoTitles([{ videoId: 'video000007', title: 'Translated new title', observedAt: 4000 }], { lookUpTitles: false })
  const newTitles = () => documents.find(doc => doc._id === 'feed-titles:video000007')
  assert.deepEqual(newTitles()?.titles.map(({ title }) => title), ['Original new title'])

  // RSS shows a renamed original, which YouTube still translates the same.
  await recordFeedVideoTitles([{ videoId: 'video000007', title: 'Original renamed title', observedAt: 5000, original: true }], { lookUpTitles: false })
  await recordFeedVideoTitles([{ videoId: 'video000007', title: 'Translated new title', observedAt: 6000 }], { lookUpTitles: false })
  // A card that looked up the original as RSS showed the rename reports it late.
  await recordOriginalFeedTitles([{ videoId: 'video000007', feedTitle: 'Translated new title', title: 'Original new title', lookedUpAt: 5000 }])
  assert.deepEqual(newTitles().titles.map(({ title }) => title), ['Original new title', 'Original renamed title'],
    'an original that cards looked up before the rename is not saved again')
  await recordOriginalFeedTitles([{ videoId: 'video000007', feedTitle: 'Translated new title', title: 'Original renamed title', lookedUpAt: 6500 }])
  assert.deepEqual(newTitles().titles.map(({ title }) => title), ['Original new title', 'Original renamed title'])
  assert.equal(newTitles().pendingTitle, undefined, 'a later lookup resolves the translation')
  assert.equal(oembedRequests.length, requests)
})

test('does not save an original title that a shared lookup fetched before a feed showed a new one', async () => {
  const fetchOembed = globalThis.__oembedFetch
  let requested
  const request = new Promise(resolve => { requested = resolve })
  let respond
  globalThis.__oembedFetch = () => {
    requested()
    return new Promise(resolve => { respond = resolve })
  }
  const observe = (title, original = false) =>
    recordFeedVideoTitles([{ videoId: 'video000014', title, observedAt: Date.now(), original }])

  const earlier = observe('Translated title')
  await request
  await observe('Renamed original title', true)
  // A later refresh shares the lookup that is still in flight.
  const later = observe('Translated title')
  respond(Response.json({ title: 'Old original title' }))
  await Promise.all([earlier, later])
  globalThis.__oembedFetch = fetchOembed

  const doc = documents.find(({ _id }) => _id === 'feed-titles:video000014')
  assert.deepEqual(doc.titles.map(({ title }) => title), ['Renamed original title'])
  assert.equal(doc.pendingTitle?.feedTitle, 'Translated title', 'the next refresh looks the title up again')
})

test('does not contact YouTube for feed titles when only Invidious may be used', async () => {
  // Avoid translation is hidden then, but keeps its saved value.
  Object.assign(settings, { enableVideoMetadataCache: true, backendPreference: 'invidious', backendFallback: false, avoidTranslation: 'entire_app' })
  const requests = oembedRequests.length
  oembedTitles.video000008 = 'Original title'

  await recordSubscriptionFeedTitles([{
    field: 'videos',
    // A collaboration check writes the whole cached feed, with the uploads it only kept
    entries: [{ videoId: 'video000008', title: 'Invidious title' }, { videoId: 'video000016', title: 'Kept title', lastListedAt: 500 }],
    timestamp: 1000
  }])
  assert.equal(oembedRequests.length, requests)
  assert.deepEqual(documents.find(doc => doc._id === 'feed-titles:video000008')?.titles.map(({ title }) => title),
    ['Invidious title'], 'the feed title is kept as it is')
  assert.equal(documents.find(doc => doc._id === 'feed-titles:video000016')?.observedAt, 500, 'a kept upload was seen when last listed')
})

test('feed cards date original titles from when their lookup started', async () => {
  const source = await readFile(new URL('../../src/renderer/helpers/utils.js', import.meta.url), 'utf8')
  const start = source.indexOf('const OEMBED_CACHE_LIMIT')
  const end = source.indexOf('\n}\n', source.indexOf('export async function getOembedInfo(')) + 3
  assert.ok(start >= 0 && end > start, 'Update the harness after changing the oEmbed lookup')
  let now = 1000
  let respond
  const { getOembedInfo } = vm.runInNewContext(
    `${source.slice(start, end).replaceAll('export ', '')}; ({ getOembedInfo })`,
    { Date: { now: () => now }, fetch: () => new Promise(resolve => { respond = resolve }), console }
  )

  const lookup = getOembedInfo('video000013')
  // RSS shows a rename while YouTube still answers with the old title.
  now = 2000
  respond({ ok: true, status: 200, json: async () => ({ title: 'Old original title' }) })
  assert.equal((await lookup).fetchedAt, 1000)
})
