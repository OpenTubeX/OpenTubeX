import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModules } from '../helpers/load-module.mjs'

const id = 'abcdefghijk'
const submitted = []
const toasts = []
/** @type {Promise<void> | null} */
let permissionPrompt = null

const store = {
  getters: {
    getYtDlpDownloads: {},
    getYtDlpDownloadFolderPath: '/downloads',
    getYtDlpDownloadTemplates: '[]',
    getYtDlpSelectedTemplate: 'video:best',
    getYtDlpDownloadCustomArgs: '',
    getEnableDownloads: true,
    getHistoryCacheById: {},
    getVideoCache: {},
    getShortsCache: {},
    getLiveCache: {},
  },
  dispatch: async (action, payload) => action === 'getYoutubeUrlInfo' ? { urlType: 'video', videoId: payload.slice(-11) } : true,
  commit: () => {},
}

const [{ startTemplateDownload }, { runShareAction }] = await loadModules([
  'src/renderer/helpers/templateDownloads.js',
  'src/renderer/helpers/shareActions.js',
], {
  store,
  i18n: { global: { t: key => key, locale: { value: 'en-US' } } },
  showToast: toast => toasts.push(toast.message),
  supportsYtDlp: true,
  isAndroidBackgroundRenderer: false,
  DOWNLOADS_NEED_FOLDER: false,
  folders: { choose: async () => null },
  ytDlp: {
    // The download menu's request waits at the notification permission prompt.
    ytDlpDownload: async (payload, retryDownloadId, { askNotificationPermission }) => {
      if (askNotificationPermission) await permissionPrompt
      submitted.push(payload.videoId)
      return { id: submitted.length }
    },
    ytDlpListDownloads: async () => [],
  },
}, { modules: { 'src/renderer/helpers/videoMetadata.js': { loadVideoMetadata: async videoId => ({ videoId, title: 'Shared video' }) } } })

test('a shared video that the download menu is starting is not downloaded twice', async () => {
  let answer
  permissionPrompt = new Promise(resolve => { answer = resolve })
  const menu = startTemplateDownload('video:best', { videoId: id, title: 'Shared video' }, { t: key => key, locale: 'en-US' })
  const shared = await runShareAction('download', `https://youtu.be/${id}`, new AbortController().signal)
  assert.deepEqual(shared, { ok: false, message: 'Downloads.Already Downloading' })
  answer()
  await menu
  assert.deepEqual(submitted, [id])
  assert.deepEqual(toasts, ['Downloads.Download Started'])
  // Once the menu's download started, a share starts its own again.
  assert.equal((await runShareAction('download', `https://youtu.be/${id}`, new AbortController().signal)).ok, true)
  assert.deepEqual(submitted, [id, id])
})
