import assert from 'node:assert/strict'
import test from 'node:test'
import { connectNativeCore, until } from '../helpers/native-core.mjs'

const { Capacitor } = globalThis
const { nativePromise } = Capacitor
/** What the plugin removes from its list. @type {(ids: number[]) => void} */
let clear = () => {}
Capacitor.PluginHeaders.push({ name: 'YtDlp', methods: ['clear', 'list', 'info', 'configure'].map(name => ({ name, rtype: 'promise' })) })
Capacitor.nativePromise = async (plugin, method, options) => {
  if (plugin !== 'YtDlp') return nativePromise(plugin, method, options)
  if (method === 'clear') clear(options.ids)
  return { ok: true, downloads: [] }
}

const { default: store } = await import('../../src/renderer/store/index.js')
const { downloadsApi, downloadSlices } = await import('../../src/nativeCore/api/downloads.js')
const core = await connectNativeCore(downloadsApi)

test('a template never replaces another one with the name it is saved under', async () => {
  const saved = JSON.stringify([{ name: 'Mine', options: { mode: 'audio' } }])
  await store.dispatch('updateYtDlpDownloadTemplates', saved)
  await store.dispatch('updateYtDlpSelectedTemplate', 'video:best')
  const input = { page: 'prompt', videoId: '', externalUrl: 'https://media.example/video', title: 'Video' }
  downloadSlices['downloads.prompt'].open(input)
  await core.call('downloads.prompt.set', { ...input, option: 'embedMetadata', value: true })
  assert.equal(await core.call('downloads.prompt.saveTemplate', { ...input, name: 'Mine' }), false)
  assert.equal(store.getters.getYtDlpDownloadTemplates, saved)
  assert.equal(await core.call('downloads.prompt.saveTemplate', { ...input, name: 'Other' }), true)
  assert.deepEqual(JSON.parse(store.getters.getYtDlpDownloadTemplates).map(({ name }) => name), ['Mine', 'Other'])
})

test('the list keeps a download that was retried while it was cleared', async () => {
  for (const id of [1, 2]) store.commit('upsertYtDlpDownload', { id, title: `Download ${id}`, status: 'failed', files: [] })
  // The plugin tells which ones it removed. The other one runs again.
  clear = () => {
    store.commit('removeYtDlpDownload', 1)
    store.commit('upsertYtDlpDownload', { id: 2, title: 'Download 2', status: 'downloading', files: [] })
  }
  const input = { page: 'downloads' }
  downloadSlices['downloads.page'].open(input)
  await core.call('downloads.bulk', { ...input, action: 'clear' })
  await until(() => !store.getters.getYtDlpDownloads[1])
  assert.equal(store.getters.getYtDlpDownloads[2].status, 'downloading')
})
