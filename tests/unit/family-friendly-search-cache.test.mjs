import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, reactive, ref } from 'vue'

import { loadModule } from '../helpers/load-module.mjs'
import { mountComponent } from '../helpers/mount-component.mjs'

test('changing the backend or family friendly results drops searches cached under the other setting', async () => {
  const { sideEffectHandlers } = await loadModule('src/renderer/store/modules/settings.js')
  for (const [setting, value] of [['showFamilyFriendlyOnly', true], ['backendPreference', 'invidious']]) {
    const commits = []
    sideEffectHandlers[setting]({ commit: (name, value) => commits.push([name, [...value]]) }, value)
    assert.deepEqual(commits, [['setSessionSearchHistory', []]], setting)
  }
})

test('enabling family friendly results searches again instead of keeping unrestricted results', async () => {
  for (const apiUsed of ['local', 'invidious', 'yt-dlp']) {
    const searches = []
    const getters = reactive({ getShowFamilyFriendlyOnly: true })
    const { bindings } = await mountComponent('src/renderer/views/SearchPage/SearchPage.vue', {
      stand: {
        checkSearchCache: ({ query }) => searches.push(query),
        onMounted() {},
        store: { getters },
        useOwnRoute: () => () => true,
        useRouter() {},
        useRoute: () => ({ query: {}, params: { query: 'query' } }),
      },
    })
    bindings.apiUsed.value = apiUsed
    bindings.query.value = 'query'
    getters.getShowFamilyFriendlyOnly = false
    await nextTick()
    assert.deepEqual(searches, [], apiUsed)
    getters.getShowFamilyFriendlyOnly = true
    await nextTick()
    assert.deepEqual(searches, ['query'], apiUsed)
  }
})

test('an open search moves to a new backend, but a hidden one only once it shows', async () => {
  const searches = []
  const isTabPresented = ref(true)
  const getters = reactive({ getBackendPreference: 'local' })
  await mountComponent('src/renderer/views/SearchPage/SearchPage.vue', {
    stand: {
      store: { getters, commit() {} },
      useOwnRoute: () => () => true,
      useRouter() {},
      useRoute: () => ({ query: { platform: 'youtube' }, params: { query: 'query' } }),
      useTabContext: () => ({ tabId: 'tab', isTabPresented }),
      search: () => searches.push(getters.getBackendPreference),
    },
  })
  getters.getBackendPreference = 'invidious'
  await nextTick()
  assert.deepEqual(searches, ['local', 'invidious'])

  isTabPresented.value = false
  getters.getBackendPreference = 'yattee'
  await nextTick()
  assert.equal(searches.length, 2)
  isTabPresented.value = true
  await nextTick()
  assert.deepEqual(searches, ['local', 'invidious', 'yattee'])
})
