import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { nextTick } from 'vue'

import { mountComponent } from '../helpers/mount-component.mjs'

for (const metadata of [{ title: 'New title' }, { isLoading: false }]) {
  test(`metadata ${Object.keys(metadata)[0]} updates cannot strand an unloading tab`, async t => {
    let finishDisposal
    let disposals = 0
    const disposal = new Promise(resolve => { finishDisposal = resolve })
    const { props, bindings: { initialized }, unmount } = await mountComponent('src/renderer/components/TabContent/TabContent.vue', {
      props: { tab: { id: 'watch', loadState: 'loaded', mountRevision: 1, refreshKey: 0, history: [], historyIndex: 0, route: { fullPath: '/watch/video' } } },
      stand: {
        getTabNavigationService: () => ({ setLoadingSource() {}, createRouterFacade: () => ({}), disposeTab() {}, resolve: path => ({ path, fullPath: path }) }),
        tabLifecycleService: { register: () => () => {}, run() { disposals++; return disposal } },
        store: { commit() {}, getters: { getActiveTabId: null } },
        document: {},
        MutationObserver: class { observe() {} disconnect() {} },
      },
      load: { shallow: true },
    })
    t.after(unmount)
    await setImmediate()
    props.tab = { ...props.tab, loadState: 'unloaded', refreshKey: 1 }
    await nextTick()
    assert.equal(disposals, 1)
    props.tab = { ...props.tab, ...metadata }
    await nextTick()
    finishDisposal()
    await setImmediate()
    assert.equal(disposals, 1, 'notify the disposed instance once')
    assert.equal(initialized.value, false, 'remove the player after disposal completes')
  })
}
