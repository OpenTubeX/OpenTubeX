import assert from 'node:assert/strict'
import test from 'node:test'
import { readBackupData } from '../../src/datastores/backupReaders.js'
import { loadModule } from '../helpers/load-module.mjs'
import { setUpComposable } from '../helpers/mount-component.mjs'

async function loadExport({ cancel = false, sections = ['settings', 'profiles', 'playlists', 'history', 'searchHistory', 'watchStats'], fail = false, electron = false, unsentWrites = 0 } = {}) {
  let active = true
  const events = []
  const sendWrites = name => new Promise(resolve => setImmediate(() => {
    if (unsentWrites > 0) events.push(`sent ${name} writes`)
    resolve()
  }))
  const toasts = []
  const read = () => new Promise(resolve => setImmediate(() => {
    active = false
    events.push('read')
    resolve([])
  }))
  const process = { env: { IS_ELECTRON: electron } }
  const window = {
    showSaveFilePicker: async () => {
      events.push('picker')
      if (!active) throw new DOMException("Failed to execute 'showSaveFilePicker' on 'Window': Must be handling a user gesture to show a file picker.", 'SecurityError')
      if (cancel) throw new DOMException('Canceled', 'AbortError')
      return {
        createWritable: async () => ({
          write: async content => events.push(content instanceof Blob ? await content.text() : content),
          close: async () => events.push('close')
        })
      }
    },
    // The main process reads the selected collections in a worker.
    ftElectron: {
      createBackupArchive: (selected, settings) => new Promise((resolve, reject) => setImmediate(() => {
        active = false
        events.push(Array.from(selected), settings === undefined ? 'no settings' : 'settings')
        if (fail) reject(new Error('Backup archive is too large'))
        else resolve(new TextEncoder().encode('archive bytes'))
      }))
    },
  }
  const { writeFileWithPicker } = await loadModule('src/renderer/helpers/utils.js', { process, window })
  const settings = await setUpComposable('src/renderer/composables/useDataTransfer.js', {
    stand: {
      process,
      window,
      writeFileWithPicker,
      store: { getters: { getProfileList: [], getTransferableSettings: {} } },
      selectedExportSections: { value: sections },
      readBackupData,
      backupLibrary: {
        openDatastore: () => ({ findAsync: () => Object.assign(read(), { sort() { return this } }), findOneAsync: read }),
        findProfiles: read,
        findSyncDeviceId: read,
      },
      // Writes still being serialized in this window are sent before the archive.
      DBPlaylistHandlers: { sent: () => sendWrites('playlist') },
      DBHistoryHandlers: { sent: () => sendWrites('history') },
      deepCopy: value => value,
      runBackgroundJob: async (operation, data) => {
        assert.equal(operation, 'createUnifiedBackup')
        if (fail) throw new Error('Backup archive is too large')
        events.push(Object.keys(data))
        return 'archive bytes'
      },
      showToast: toast => toasts.push(toast.message),
    },
  })
  return { exportBackup: settings.exportUnifiedBackup, events, toasts }
}

for (const electron of [false, true]) {
  const platform = electron ? 'desktop' : 'browser'

  test(`${platform} backup export opens the save picker while the click gesture is active, before database reads`, async () => {
    const state = await loadExport({ electron })
    await state.exportBackup()
    assert.deepEqual(state.toasts, ['Settings.Data Settings.Backup exported'])
    assert.equal(state.events[0], 'picker')
    assert.ok(state.events.includes('archive bytes'))
    assert.equal(state.events.at(-1), 'close')
  })

  test(`canceling ${platform} backup export does not read the databases or show a success toast`, async () => {
    const state = await loadExport({ cancel: true, electron })
    await state.exportBackup()
    assert.deepEqual(state.events, ['picker'])
    assert.deepEqual(state.toasts, [])
  })

  test(`${platform} export reads only the selected categories`, async () => {
    const state = await loadExport({ sections: ['searchHistory'], electron })
    await state.exportBackup()
    assert.deepEqual(Array.from(state.events.find(Array.isArray)), ['searchHistory'])
    if (electron) assert.ok(state.events.includes('no settings'))
    // The profiles tell which separate profiles' searches to include.
    else assert.equal(state.events.filter(event => event === 'read').length, 2)
  })

  test(`failed ${platform} backup preparation leaves the destination untouched and reports the error`, async () => {
    const state = await loadExport({ fail: true, electron })
    await state.exportBackup()
    assert.equal(state.events.includes('archive bytes'), false)
    assert.equal(state.events.includes('close'), false)
    assert.deepEqual(state.toasts, ['Settings.Data Settings.Unable to write file: Error: Backup archive is too large'])
  })
}

test('desktop export sends pending history and playlist writes before reading the library', async () => {
  const state = await loadExport({ electron: true, unsentWrites: 1 })
  await state.exportBackup()
  const archived = state.events.findIndex(Array.isArray)
  assert.ok(state.events.indexOf('sent history writes') < archived)
  assert.ok(state.events.indexOf('sent playlist writes') < archived)
  assert.ok(state.events.indexOf('sent history writes') > 0)
})

test('desktop export passes the current settings when they are selected', async () => {
  const state = await loadExport({ sections: ['settings', 'history'], electron: true })
  await state.exportBackup()
  assert.deepEqual(Array.from(state.events.find(Array.isArray)), ['settings', 'history'])
  assert.ok(state.events.includes('settings'))
})
