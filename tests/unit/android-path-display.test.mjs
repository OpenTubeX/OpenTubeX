import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'
import { mountComponent } from '../helpers/mount-component.mjs'

const env = { IS_CAPACITOR: true }
const { displayAndroidPath } = await loadModule('src/renderer/helpers/androidStorage.js', {
  process: { env },
  registerPluginOnce: () => ({}),
})

for (const [path, display] of [
  ['content://com.android.externalstorage.documents/tree/primary%3ADownload%2FOpenTubeX/document/primary%3ADownload%2FOpenTubeX%2FFAKE', '/sdcard/Download/OpenTubeX/FAKE'],
  ['content://com.android.externalstorage.documents/tree/%XX', 'content://com.android.externalstorage.documents/tree/%XX'],
  ['content://com.android.providers.downloads.documents/tree/raw%3A%2Fstorage%2Femulated%2F0%2FDownload%2FOTX/document/raw%3A%2Fstorage%2Femulated%2F0%2FDownload%2FOTX%2Fclip.webm', '/sdcard/Download/OTX/clip.webm'],
  ['content://com.android.providers.downloads.documents/tree/msf%3A42', 'content://com.android.providers.downloads.documents/tree/msf%3A42'],
]) {
  test(`download destination display: ${path}`, async () => {
    const { bindings } = await mountComponent('src/renderer/views/Downloads/DownloadRow.vue', {
      props: { download: { status: 'completed', destinations: [path], files: [] } },
      stand: { displayAndroidPath, process: { env }, useStore: () => ({ getters: {} }) },
    })
    assert.equal(bindings.destinations.value[0], display)
  })
}
