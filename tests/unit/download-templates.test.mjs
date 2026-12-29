import assert from 'node:assert/strict'
import test from 'node:test'

import {
  baseDownloadOptions,
  getDownloadTemplateOptions,
  invalidDownloadTimes,
  normalizeDownloadOptions,
  replaceAutomaticDownloadTemplateReferences
} from '../../src/renderer/helpers/downloadTemplates.js'
import { loadModule } from '../helpers/load-module.mjs'

test('resolves built-in, current custom, and legacy custom template options', () => {
  assert.deepEqual(getDownloadTemplateOptions('audio:mp3'), {
    mode: 'audio',
    audioFormat: 'mp3',
    embedThumbnail: true,
    embedMetadata: true
  })
  assert.deepEqual(getDownloadTemplateOptions('template:Podcast', [{
    name: 'Podcast',
    options: { mode: 'audio', audioFormat: 'opus' }
  }]), { mode: 'audio', audioFormat: 'opus' })
  assert.deepEqual(getDownloadTemplateOptions('template:Legacy', [{
    name: 'Legacy',
    args: '--write-description'
  }]), { mode: 'video', customArgs: '--write-description' })
  assert.equal(getDownloadTemplateOptions('template:Missing', []), null)
})

test('moves automatic download rules away from renamed or deleted templates', () => {
  const rules = JSON.stringify({
    first: { template: 'template:Old', includeVideos: true },
    second: { template: 'video:720', includeVideos: true }
  })

  assert.deepEqual(JSON.parse(replaceAutomaticDownloadTemplateReferences(
    rules,
    'template:Old',
    'template:New'
  )), {
    first: { template: 'template:New', includeVideos: true },
    second: { template: 'video:720', includeVideos: true }
  })
  assert.equal(replaceAutomaticDownloadTemplateReferences(rules, 'template:Missing', 'video:best'), rules)
})

test('a rule keeps a template that exists when desktop windows cannot save a rename or deletion', async t => {
  const { IS_ELECTRON } = process.env
  process.env.IS_ELECTRON = 'true'
  t.after(() => {
    if (IS_ELECTRON === undefined) delete process.env.IS_ELECTRON
    else process.env.IS_ELECTRON = IS_ELECTRON
  })
  t.mock.method(console, 'error', () => {})
  let saved
  let savesLeft
  let beforeRules = () => {}
  const { saveDownloadTemplate, deleteDownloadTemplate } = await loadModule('src/renderer/helpers/saveDownloadTemplates.js', {
    window: { ftElectron: { prepareAutomaticDownloadRulesWrite: () => async () => {} } },
    defaultUpdaterId: id => id,
    saveSettingsTogether: async (_store, _ids, update) => { await update(); return true },
    store: {
      getters: {
        get getYtDlpDownloadTemplates() { return saved.ytDlpDownloadTemplates },
        get getYtDlpSelectedTemplate() { return saved.ytDlpSelectedTemplate },
      },
      dispatch: async (id, update) => {
        if (id === 'ytDlpAutomaticDownloadRules') await beforeRules()
        if (savesLeft-- <= 0) return false
        saved[id] = id === 'ytDlpAutomaticDownloadRules' ? update.value(saved[id]) : update
        return true
      },
    },
  })
  const run = async (action, count) => {
    saved = {
      ytDlpDownloadTemplates: JSON.stringify([{ name: 'Old', options: {} }]),
      ytDlpSelectedTemplate: 'template:Old',
      ytDlpAutomaticDownloadRules: JSON.stringify({ channel: { template: 'template:Old' } }),
    }
    savesLeft = count
    const done = await action()
    const { template } = JSON.parse(saved.ytDlpAutomaticDownloadRules).channel
    const templates = JSON.parse(saved.ytDlpDownloadTemplates)
    assert.notEqual(getDownloadTemplateOptions(template, templates), null, `${template} after ${count} saves`)
    return [done, templates.map(({ name }) => name), saved.ytDlpSelectedTemplate, template]
  }
  const rename = () => saveDownloadTemplate({ name: 'New', options: {} }, 'Old')
  const remove = () => deleteDownloadTemplate('Old')
  for (let count = 0; count < 2; count++) assert.equal((await run(rename, count))[0], 'failed')
  // The rules use the new name by now, so trying again would only find it taken.
  assert.deepEqual(await run(rename, 2), ['saved', ['Old', 'New'], 'template:Old', 'template:New'])
  assert.deepEqual(await run(rename, 3), ['saved', ['Old', 'New'], 'template:New', 'template:New'])
  for (let count = 0; count < 3; count++) assert.equal((await run(remove, count))[0], false)
  assert.deepEqual(await run(rename, 4), ['saved', ['New'], 'template:New', 'template:New'])
  assert.deepEqual(await run(remove, 3), [true, [], 'video:best', 'video:best'])

  // Another window deletes the new template before the rules use it.
  let removal
  beforeRules = async () => {
    beforeRules = () => {}
    removal = deleteDownloadTemplate('New')
    for (let turn = 0; turn < 10; turn++) await new Promise(resolve => setImmediate(resolve))
  }
  const renameAndRemove = async () => {
    const renamed = await rename()
    return await removal && renamed === 'saved'
  }
  assert.deepEqual(await run(renameAndRemove, 9), [true, [], 'video:best', 'video:best'])

  // Two saves under the same new name, so that the second one would replace the first.
  const renameAndSave = () => Promise.all([rename(), saveDownloadTemplate({ name: 'New', options: { mode: 'audio' } }, '')])
  assert.deepEqual((await run(renameAndSave, 9)).slice(0, 2), [['saved', 'taken'], ['New']])
  const saveAndRename = () => Promise.all([saveDownloadTemplate({ name: 'New', options: { mode: 'audio' } }, ''), rename()])
  assert.deepEqual((await run(saveAndRename, 9)).slice(0, 2), [['saved', 'taken'], ['Old', 'New']])
})

test('downloads the typed time range, or names the times it cannot use', () => {
  const base = baseDownloadOptions('en-US')
  const range = (startTime, endTime) => {
    const options = normalizeDownloadOptions({ startTime, endTime }, base)
    return [options.startTime, options.endTime]
  }
  assert.deepEqual(range('90', '1:2:3'), ['1:30', '1:02:03'])
  assert.deepEqual(range('1:5', '3600'), ['1:05', '1:00:00'])
  assert.deepEqual(range('', '00:01:00'), ['', '00:01:00'])

  // Automatic downloads read the template's options as they are
  const stored = options => getDownloadTemplateOptions('template:Clip', [{ name: 'Clip', options }])
  assert.deepEqual(stored({ startTime: '90', endTime: '1:2:3' }), { mode: 'video', startTime: '1:30', endTime: '1:02:03' })
  assert.deepEqual(stored({ startTime: '2:00', endTime: '90' }), { mode: 'video', startTime: '2:00', endTime: '90' })

  const invalid = (startTime, endTime, mode = 'video') => invalidDownloadTimes({ mode, startTime, endTime })
  assert.deepEqual(invalid('', ''), { start: false, end: false })
  assert.deepEqual(invalid('90', '2:0'), { start: false, end: false })
  assert.deepEqual(invalid('1:', '1:2:3:4'), { start: true, end: true })
  assert.deepEqual(invalid('2:00', '90'), { start: false, end: true })
  assert.deepEqual(invalid('', '0'), { start: false, end: true })
  // Subtitles download for the whole video
  assert.deepEqual(invalid('1:', '', 'subtitles'), { start: false, end: false })
})
