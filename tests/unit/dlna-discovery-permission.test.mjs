import assert from 'node:assert/strict'
import test from 'node:test'

import { mountComponent } from '../helpers/mount-component.mjs'

test('DLNA discovery preserves permission denials and uses the generic message for other failures', async t => {
  for (const [code, expected] of [['LOCAL_ACCESS_DENIED', 'Translated permission denial'], ['DISCOVERY_FAILED', 'Video.Player.DLNA.Error']]) {
    const toasts = []
    const { bindings, unmount } = await mountComponent('src/renderer/components/WatchDlnaCast/WatchDlnaCast.vue', {
      props: { formats: [], title: 'Video', getPlayer: () => null },
      stand: {
        dlnaCast: { discover: async () => { throw Object.assign(new Error('Translated permission denial'), { code }) } },
        retainIosMediaSources() {},
        showToast: toast => toasts.push(toast.message),
        useI18n: () => ({ t: key => key }),
        useStore: () => ({ getters: {} }),
      },
    })
    t.after(unmount)
    await bindings.refreshDevices()
    assert.deepEqual(toasts, [expected])
    assert.equal(bindings.loading.value, false)
  }
})
