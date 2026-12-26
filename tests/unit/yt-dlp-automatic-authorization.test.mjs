import assert from 'node:assert/strict'
import test from 'node:test'

import { AUTOMATIC_NUMBER_LIMITS, automaticNumber } from '../../src/ytDlpArguments.js'
import { isVideoId } from '../../src/sharedUtils.js'
import { getDownloadTemplateOptions, parseCustomDownloadTemplates } from '../../src/renderer/helpers/downloadTemplates.js'
import { loadModule } from '../helpers/load-module.mjs'

const channelId = 'UCabcdefghijklmnopqrstuv'
const videoId = 'abcdefghijk'

async function authorize(templateOptions, rule = {}) {
  const settingValues = {
    ytDlpAutomaticDownloadRules: JSON.stringify({ [channelId]: { template: 'template:Custom', maxDurationSeconds: 600, ...rule } }),
    ytDlpDownloadTemplates: JSON.stringify([{ name: 'Custom', options: templateOptions }])
  }
  const { authorizeAutomaticDownload } = await loadModule('src/main/ytDlpAutomaticDownloads.js', {
    AUTOMATIC_NUMBER_LIMITS,
    automaticNumber,
    getDownloadTemplateOptions,
    isVideoId,
    parseCustomDownloadTemplates,
    readSetting: async key => settingValues[key],
  }, { shallow: true, reuse: true })
  return authorizeAutomaticDownload({
    videoId,
    channelId,
    template: 'template:Custom',
    automaticMediaType: 'video'
  }, true)
}

test('custom template options keep their download format settings', async () => {
  const payload = await authorize({ mode: 'audio', audioFormat: 'mp3', customArgs: '--no-mtime' })
  assert.equal(payload.mode, 'audio')
  assert.equal(payload.audioFormat, 'mp3')
  assert.equal(payload.customArgs, '--no-mtime')
})

test('custom template options cannot replace the authorized video or rule constraints', async () => {
  const payload = await authorize({
    mode: 'video',
    videoId: 'zzzzzzzzzzz',
    channelId: 'UCzzzzzzzzzzzzzzzzzzzzzz',
    videoIds: ['zzzzzzzzzzz'],
    isPlaylist: true,
    playlistId: 'PLzzzzzzzzzzzzzzzz',
    maxDurationSeconds: null,
    titleExcludes: [],
    automatic: false
  }, { titleExcludes: 'Trailer' })
  assert.equal(payload.videoId, videoId)
  assert.equal(payload.channelId, channelId)
  assert.equal(payload.videoIds, undefined)
  assert.equal(payload.isPlaylist, undefined)
  assert.equal(payload.playlistId, undefined)
  assert.equal(payload.maxDurationSeconds, 600)
  assert.deepEqual(payload.titleExcludes, ['Trailer'])
  assert.equal(payload.automatic, true)
})
