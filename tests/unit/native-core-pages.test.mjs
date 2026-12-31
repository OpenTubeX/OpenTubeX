import assert from 'node:assert/strict'
import test from 'node:test'
import { onScopeDispose, ref, watch } from 'vue'

import { loadModules } from '../helpers/load-module.mjs'

const events = []
let appActive = true
const document = new EventTarget()
const pickedFiles = {}
const [{ definePage, pageApi }, { defineSlices, loadSlicesWith, sliceApi }, { answerFileRequest, fileRequest, installFilePicker }] = await loadModules([
  'src/nativeCore/pages/registry.js',
  'src/nativeCore/slices.js',
  'src/nativeCore/files.js',
], {
  store: { watch: (getter, callback, options) => watch(getter, callback, options) },
  emit: (name, data) => events.push({ name, ...data }),
  getAndroidAppActive: () => appActive,
  document,
  Capacitor: { convertFileSrc: uri => uri },
  files: pickedFiles,
})

function countingPage(options = {}) {
  const created = []
  const ended = []
  const page = definePage({
    name: 'counting',
    identity: input => input.id,
    create(input, { signal }) {
      created.push(input.id)
      onScopeDispose(() => ended.push([input.id, signal.aborted]))
      return { state: () => input.id, update: (next, returned) => { Object.assign(page, { updated: next.tab, returned }) } }
    },
    ...options,
  })
  return Object.assign(page, { created, ended })
}

test('going back finds a page as it was, and another address starts a new one', () => {
  const page = countingPage()
  page.slice.open({ page: 'p1', id: 'a' }).close()
  const again = page.slice.open({ page: 'p1', id: 'a', tab: 'about' })
  assert.deepEqual([page.created, page.updated, page.returned], [['a'], 'about', false])
  again.close()
  const other = page.slice.open({ page: 'p1', id: 'b' })
  assert.equal(other.read(), 'b')
  other.close()
  assert.deepEqual([page.created, page.ended], [['a', 'b'], [['a', true]]])
  for (const name of ['p1/queue', 'p10']) page.slice.open({ page: name, id: name }).close()
  pageApi['page.close']({ pages: ['p1'] })
  assert.deepEqual(page.ended.slice(1).map(([id]) => id), ['b', 'p1/queue'], 'a closed page ends with its parts')
  pageApi['page.close']({ pages: ['p10'] })
})

test('only idle pages end when many are kept, the oldest first', () => {
  const page = countingPage()
  const shown = page.slice.open({ page: 'shown', id: 'shown' })
  for (let index = 0; index < 30; index++) page.slice.open({ page: `idle${index}`, id: index }).close()
  assert.deepEqual(page.ended.map(([id]) => id), [0, 1, 2, 3, 4, 5])
  shown.close()
  pageApi['page.close']({ pages: Array.from({ length: 30 }, (_, index) => `idle${index}`).concat('shown') })
  assert.equal(page.ended.length, 31)
})

test('a page that is not kept ends when nothing shows it, and reloading ends its requests', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = countingPage({ keepIdle: false })
  const first = page.slice.open({ page: 'q', id: 'a' })
  const second = page.slice.open({ page: 'q', id: 'a' })
  first.close()
  assert.equal(page.ended.length, 0)
  pageApi['page.reload']({ page: 'q' })
  assert.deepEqual([page.created, page.ended], [['a', 'a'], [['a', true]]])
  assert.equal(second.read(), 'a')
  second.close()
  t.mock.timers.tick(1000)
  assert.equal(page.ended.length, 2)
  assert.throws(() => page.get({ page: 'q' }))
})

test('a page that is not kept waits while the app is behind another one, such as a file picker', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = countingPage({ keepIdle: false })
  page.slice.open({ page: 'form', id: 'a' }).close()
  appActive = false
  document.dispatchEvent(new Event('opentubex:android-app-active-change'))
  t.mock.timers.tick(1000)
  appActive = true
  const back = page.slice.open({ page: 'form', id: 'a' })
  assert.deepEqual([page.created, page.ended, page.returned], [['a'], [], true])
  back.close()
  t.mock.timers.tick(1000)
  assert.equal(page.ended.length, 1)
})

test('a slice sends its value again only when what it shows changed', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const count = ref(1)
  defineSlices({ parity: () => ({ odd: count.value % 2 === 1 }) })
  await sliceApi['slice.open']({ id: 's1', name: 'parity' })
  t.mock.timers.tick(0)
  for (const [value, sent] of [[3, 1], [4, 2], [6, 2]]) {
    count.value = value
    await Promise.resolve()
    t.mock.timers.tick(1000)
    assert.equal(events.filter(event => event.id === 's1').length, sent, `after ${value}`)
  }
  sliceApi['slice.close']({ id: 's1' })
})

test('a slice whose page closed says that nothing is left to show', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const session = ref({ title: 'open' })
  defineSlices({ media: () => session.value && session.value.title })
  await sliceApi['slice.open']({ id: 's5', name: 'media' })
  t.mock.timers.tick(0)
  session.value = undefined
  await Promise.resolve()
  t.mock.timers.tick(1000)
  // The app cannot read a message without a value.
  assert.deepEqual(events.filter(event => event.id === 's5').map(event => event.value), ['open', null])
  sliceApi['slice.close']({ id: 's5' })
})

test('a slice that is closed while its area loads stays closed', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let finish
  const loaded = new Promise(resolve => { finish = resolve })
  loadSlicesWith(async name => {
    await loaded
    if (name.startsWith('area.')) defineSlices({ [name]: () => 'late' })
  })
  const opening = sliceApi['slice.open']({ id: 's2', name: 'area.page' })
  const kept = sliceApi['slice.open']({ id: 's3', name: 'area.page' })
  sliceApi['slice.close']({ id: 's2' })
  finish()
  await Promise.all([opening, kept])
  t.mock.timers.tick(0)
  assert.deepEqual(events.filter(event => event.value === 'late').map(event => event.id), ['s3'])
  sliceApi['slice.close']({ id: 's3' })
  await assert.rejects(sliceApi['slice.open']({ id: 's4', name: 'constructor' }))
})

test('the user picks files in the interface, and an old answer changes nothing', async t => {
  installFilePicker()
  t.mock.method(globalThis, 'fetch', async uri => ({ ok: true, blob: async () => new Blob([`content of ${uri}`]) }))
  const replaced = pickedFiles.pickFile({ description: 'Backup', acceptedTypes: { 'application/zip': '.zip' } })
  const firstId = fileRequest.value.id
  assert.deepEqual([fileRequest.value.mimeTypes, fileRequest.value.multiple], [['application/zip'], false])

  const picking = pickedFiles.pickFiles({ description: 'Playlists', acceptedTypes: { 'application/x-freetube-db': '.db', 'text/csv': '.csv' } })
  // Android has no type for databases, so its picker offers every file.
  assert.deepEqual([fileRequest.value.mimeTypes, fileRequest.value.multiple], [['*/*'], true])
  assert.equal(await replaced, null)
  answerFileRequest(firstId, [{ uri: 'content://old', name: 'old.zip' }])
  assert.notEqual(fileRequest.value, null)
  answerFileRequest(fileRequest.value.id, [{ uri: 'content://1', name: 'a.db' }])
  const [file] = await picking
  assert.deepEqual([file.name, await file.text(), fileRequest.value], ['a.db', 'content of content://1', null])
})
