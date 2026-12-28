import assert from 'node:assert/strict'
import test from 'node:test'

import {
  baseDownloadOptions,
  getDownloadTemplateOptions,
  invalidDownloadTimes,
  normalizeDownloadOptions,
  replaceAutomaticDownloadTemplateReferences
} from '../../src/renderer/helpers/downloadTemplates.js'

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
