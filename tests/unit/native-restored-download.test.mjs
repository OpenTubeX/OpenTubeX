import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'
import { until } from '../helpers/native-core.mjs'

const { Capacitor } = globalThis
const { nativePromise } = Capacitor
/** The list of downloads, which the plugin answers with once the test lets it. */
const list = Promise.withResolvers()
Capacitor.PluginHeaders.push({ name: 'YtDlp', methods: [{ name: 'list', rtype: 'promise' }] })
Capacitor.nativePromise = async (plugin, method, options) => plugin === 'YtDlp' ? list.promise : nativePromise(plugin, method, options)

const { closePages, openPage, videos } = await import('../helpers/native-watch-page.mjs')
const { fetch } = globalThis

afterEach(closePages)

test('the video of a restored tab plays from its file, although its details or the lost connection come before the list of downloads', async t => {
  let answers = 0
  globalThis.fetch = async (...args) => {
    const answer = await fetch(...args)
    answers++
    return answer
  }
  videos.restoredv02 = { error: 'This video was removed' }
  const online = await openPage('/watch/restoredv01', { tabId: 'online' })
  const removed = await openPage('/watch/restoredv02', { tabId: 'removed' })
  await until(() => answers >= 2)
  // Enough turns for the pages to use the answers
  for (let turns = 0; turns < 50; turns++) await new Promise(resolve => setImmediate(resolve))

  t.mock.getter(window.navigator, 'onLine', () => false)
  window.dispatchEvent(new window.Event('offline'))
  const offline = await openPage('/watch/restoredv03?downloadId=3', { tabId: 'offline' })
  for (let turns = 0; turns < 50; turns++) await new Promise(resolve => setImmediate(resolve))
  const pages = [online, removed, offline]
  for (const page of pages) assert.deepEqual([page.commands('load').length, page.vm.errorMessage], [0, null])

  list.resolve({
    downloads: [1, 2, 3].map(id => ({
      id,
      videoId: `restoredv0${id}`,
      title: 'Downloaded',
      mode: 'video',
      status: 'completed',
      files: [{ videoId: `restoredv0${id}`, path: `/storage/emulated/0/Movies/${id}.mp4`, extension: 'mp4' }],
    })),
  })
  for (const [index, page] of pages.entries()) {
    const load = await page.load(1)
    assert.deepEqual([load.localFile, load.legacyFormats[0].url], [true, `file:///storage/emulated/0/Movies/${index + 1}.mp4`])
  }
})
