import assert from 'node:assert/strict'
import test from 'node:test'
import { importWithStubs, sourceUrl } from '../helpers/module-stubs.mjs'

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
  },
  dispatch: async (action, payload) => action === 'getYoutubeUrlInfo' ? { urlType: 'video', videoId: payload.slice(-11) } : true,
  commit: () => {},
}

const [{ startTemplateDownload }, { runShareAction }] = await importWithStubs([
  sourceUrl('src/renderer/helpers/templateDownloads.js'),
  sourceUrl('src/renderer/helpers/shareActions.js'),
], {
  [sourceUrl('src/renderer/store/index.js')]: { default: store },
  [sourceUrl('src/renderer/i18n/index.js')]: { default: { global: { t: key => key, locale: { value: 'en-US' } } } },
  [sourceUrl('src/renderer/helpers/utils.js')]: { showToast: toast => toasts.push(toast.message) },
  [sourceUrl('src/renderer/helpers/videoMetadata.js')]: { loadVideoMetadata: async videoId => ({ videoId, title: 'Shared video' }) },
  [sourceUrl('src/renderer/helpers/ytDlpCapabilities.js')]: { supportsYtDlp: true },
  [sourceUrl('src/renderer/helpers/androidBackgroundSync.js')]: { isAndroidBackgroundRenderer: false },
  [sourceUrl('src/renderer/platform/folders.js')]: { DOWNLOADS_NEED_FOLDER: false, folders: { choose: async () => null } },
  [sourceUrl('src/renderer/helpers/ytDlp.js')]: {
    ytDlp: {
      // The download menu's request waits at the notification permission prompt.
      ytDlpDownload: async (payload, retryDownloadId, { askNotificationPermission }) => {
        if (askNotificationPermission) await permissionPrompt
        submitted.push(payload.videoId)
        return { id: submitted.length }
      },
      ytDlpListDownloads: async () => [],
    },
  },
})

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
