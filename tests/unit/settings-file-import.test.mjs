import assert from 'node:assert/strict'
import test from 'node:test'
import { parseLineDelimitedJson } from '../../src/renderer/helpers/line-delimited-json.js'
import { isRecord } from '../../src/sharedUtils.js'
import { loadDatastoreHandlers } from '../helpers/datastore-handlers.mjs'
import { loadModule } from '../helpers/load-module.mjs'
import { setUpComposable } from '../helpers/mount-component.mjs'

async function importFile(content, failingKeys = [], authorizedRulesWrite = null) {
  const changes = {}
  const toasts = []
  const settings = { uiScale: 100, rememberHistory: true, ytDlpAutomaticDownloadRules: '{}', syncServerToken: 'private' }
  const { importSettings } = await setUpComposable('src/renderer/composables/useDataTransfer.js', {
    stand: {
      parseLineDelimitedJson,
      isRecord,
      authorizeAutomaticDownloadRulesWrite: () => authorizedRulesWrite,
      readFileWithPicker: async () => {
      // The click's activation expires while the file dialog is open.
        authorizedRulesWrite = null
        return content === null ? null : { content }
      },
      migrateLegacySettings: value => value,
      defaultUpdaterId: key => key,
      withSharedSettings: operation => operation(),
      saveSettingsTogether: async (_store, _ids, update) => { await update(); return true },
      NON_TRANSFERABLE_SETTINGS: new Set(['syncServerToken']),
      transferableSettings: { value: { uiScale: 100, rememberHistory: true, ytDlpAutomaticDownloadRules: '{}' } },
      store: {
        getters: {},
        state: { settings },
        dispatch: async (key, value) => {
          if (failingKeys.includes(key)) return false
          changes[key] = value
          return true
        },
      },
      showToast: toast => toasts.push(toast),
      useI18n: () => ({ t: (key, values) => values ? `${key} ${JSON.stringify(values)}` : key }),
      console: { error() {} },
    }
  })
  await importSettings()
  return { applied: Object.keys(changes).length ? [changes] : [], toasts }
}

test('imports a settings object and a one-row settings database', async () => {
  for (const content of ['{"uiScale":125}', '\uFEFF{"uiScale":125}', '{"_id":"uiScale","value":125}\n']) {
    const result = await importFile(content)
    assert.deepEqual(result.applied, [{ uiScale: 125 }])
    assert.equal(result.toasts.at(-1).message, 'Settings.Data Settings.All settings have been successfully imported')
  }
})

test('settings database import skips malformed rows and preserves valid values', async () => {
  const result = await importFile([
    '{"_id":"uiScale","value":125}',
    '{truncated',
    'null',
    '{"_id":"theme"}',
    '{"_id":"rememberHistory","value":false}',
  ].join('\n'))
  assert.deepEqual(result.applied, [{ uiScale: 125, rememberHistory: false }])
  assert.ok(result.toasts.some(toast => toast.message.includes('Invalid JSON row')))
  assert.ok(result.toasts.some(toast => toast.message.includes('insufficient data')))
})

test('invalid settings files report failure without applying settings or announcing success', async () => {
  for (const content of ['', '{truncated', 'null', '[]', '42', '"settings"',
    '{"_id":"uiScale"}', '{"value":125}', '{"_id":"","value":125}',
    '{"unknownSetting":true}', '{"syncServerToken":"replacement"}']) {
    const result = await importFile(content)
    assert.deepEqual(result.applied, [], content)
    assert.ok(result.toasts.length > 0, content)
    assert.ok(result.toasts.every(toast => toast.icon[1] === 'circle-exclamation'), content)
  }
})

test('settings that fail to save are reported instead of announcing success', async () => {
  const toastText = toasts => toasts.map(toast => `${toast.icon[1]}: ${toast.message}`)
  const partial = await importFile('{"uiScale":125,"rememberHistory":false}', ['uiScale'])
  assert.deepEqual(partial.applied, [{ rememberHistory: false }])
  assert.deepEqual(toastText(partial.toasts), [
    'circle-exclamation: Settings.Data Settings.Some settings could not be imported {"failed":1,"total":2}',
  ])

  const failed = await importFile('{"uiScale":125}', ['uiScale'])
  assert.deepEqual(toastText(failed.toasts), ['circle-exclamation: Settings.Data Settings.Settings could not be imported'])
})

test('imported automatic download rules use the write authorized by the import click', async () => {
  const authorizedWrite = async () => null
  const result = await importFile('{"ytDlpAutomaticDownloadRules":"{\\"UC1\\":{}}"}', [], authorizedWrite)
  assert.equal(result.applied[0].ytDlpAutomaticDownloadRules.value, '{"UC1":{}}')
  assert.equal(result.applied[0].ytDlpAutomaticDownloadRules.authorizedWrite, authorizedWrite)
})

test('an import saves its settings in one piece, and other changes at once', async t => {
  const { db, Settings } = await loadDatastoreHandlers(t)
  const saved = async id => (await db.settings.findOneAsync({ _id: id }))?.value
  await Settings.upsert('defaultQuality', '720')

  await Settings.upsert('syncServerSettingUpdatedAt', { defaultQuality: 1 })

  await Settings.saveTogether(['defaultQuality'], async () => {
    await Settings.upsert('syncServerSettingUpdatedAt', { defaultQuality: 2 })
    await Settings.upsert('defaultQuality', '1080')
    await Settings.upsert('syncServerSettingUpdatedAt', { defaultQuality: 2, defaultVolume: 3 })
    await Settings.upsert('defaultVolume', 0.5)
    assert.equal((await Settings._findOne('defaultQuality')).value, '1080')
    assert.deepEqual([await saved('defaultQuality'), await saved('defaultVolume')], ['720', 0.5])
    // Sync needs the edit time of a saved value.
    assert.deepEqual(await saved('syncServerSettingUpdatedAt'), { defaultQuality: 1, defaultVolume: 3 })
  })
  assert.equal(await saved('defaultQuality'), '1080')
  assert.deepEqual(await saved('syncServerSettingUpdatedAt'), { defaultQuality: 2, defaultVolume: 3 })

  t.mock.method(db.settings, 'replaceManyAsync', async () => { throw new Error('The disk is full') }, { times: 1 })
  await assert.rejects(Settings.saveTogether(['defaultQuality'], () => Settings.upsert('defaultQuality', '480')))
  assert.equal((await Settings._findOne('defaultQuality')).value, '1080')

  await assert.rejects(Settings.saveTogether(['defaultQuality'], async () => {
    await Settings.upsert('defaultQuality', '360')
    throw new Error('Another setting could not be saved')
  }))
  assert.equal(await saved('defaultQuality'), '1080')
})

test('a failed import also takes back the default speed that a lower maximum speed changes', async t => {
  const { db, Settings } = await loadDatastoreHandlers(t)
  const { default: settings, defaultUpdaterId, saveSettingsTogether } = await loadModule('src/renderer/store/modules/settings.js', {
    window: new EventTarget(),
    DBSettingHandlers: {
      findValue: async id => (await Settings._findOne(id))?.value,
      saveTogether: (ids, run) => Settings.saveTogether(ids, run),
      // The default speed takes longer to save than the setting that changes it.
      upsert: async (id, value) => {
        if (id === 'defaultPlayback') await new Promise(resolve => setTimeout(resolve, 20))
        return Settings.upsert(id, value)
      },
    },
  })
  const { state, mutations, actions } = settings
  const store = {
    state: { settings: state },
    commit: (type, value) => mutations[type](state, value),
    dispatch: async (type, value) => actions[type]({ state, commit: store.commit, dispatch: store.dispatch }, value),
  }
  const speeds = () => [state.maxVideoPlaybackRate, state.defaultPlayback]
  const saved = () => Promise.all(['maxVideoPlaybackRate', 'defaultPlayback'].map(async id => (await Settings._findOne(id))?.value))
  const importSpeeds = values => saveSettingsTogether(store, Object.keys(values), async () => {
    for (const [id, value] of Object.entries(values)) await store.dispatch(defaultUpdaterId(id), value)
  })
  await store.dispatch('updateMaxVideoPlaybackRate', 4)
  await store.dispatch('updateDefaultPlayback', 3)

  const fail = async () => { throw new Error('The disk is full') }
  for (const values of [{ maxVideoPlaybackRate: 2 }, { maxVideoPlaybackRate: 8, defaultPlayback: 6 }]) {
    t.mock.method(db.settings, 'replaceManyAsync', fail, { times: 1 })
    assert.equal(await importSpeeds(values), false)
    await new Promise(resolve => setTimeout(resolve, 60))
    assert.deepEqual([speeds(), await saved()], [[4, 3], [4, 3]])
  }

  assert.equal(await importSpeeds({ maxVideoPlaybackRate: 2 }), true)
  assert.deepEqual([speeds(), await saved()], [[2, 2], [2, 2]])

  // An import that started while another one ran goes back to what that one saved.
  const first = importSpeeds({ maxVideoPlaybackRate: 6 })
  const second = importSpeeds({ maxVideoPlaybackRate: 7 })
  const save = db.settings.replaceManyAsync.bind(db.settings)
  let saves = 0
  t.mock.method(db.settings, 'replaceManyAsync', (...args) => ++saves === 1 ? save(...args) : fail())
  assert.deepEqual(await Promise.all([first, second]), [true, false])
  assert.deepEqual([speeds(), await saved()], [[6, 2], [6, 2]])
})
