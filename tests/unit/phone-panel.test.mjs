import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, ref } from 'vue'

import { mountComponent } from '../helpers/mount-component.mjs'

for (const change of ['close', 'unmount']) {
  test(`panel scroll restoration stops after ${change} during the DOM update`, async () => {
    const scroller = ref({ scrollTop: 0 })
    let restoreCalls = 0
    const update = Promise.withResolvers()
    const { props } = await mountComponent('src/renderer/components/FtPhonePanel/FtPhonePanel.vue', {
      props: { title: 'Panel', open: false },
      stand: {
        nextTick: () => update.promise,
        restoreOverlayScrollTop() { restoreCalls++ },
        useScrollClamp: () => () => {},
        useTemplateRef: name => name === 'scroller' ? scroller : ref(null),
      },
    })
    props.open = true
    await nextTick()
    if (change === 'unmount') scroller.value = null
    else props.open = false
    await nextTick()
    update.resolve()
    await nextTick()
    assert.equal(restoreCalls, 0)
  })
}
