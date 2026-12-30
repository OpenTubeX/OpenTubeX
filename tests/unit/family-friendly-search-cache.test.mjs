import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, reactive } from 'vue'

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

test('enabling family friendly results or changing the backend searches again instead of keeping outdated results', async () => {
  for (const apiUsed of ['local', 'invidious', 'yt-dlp']) {
    const searches = []
    const getters = reactive({ getShowFamilyFriendlyOnly: true, getBackendPreference: 'local' })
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
    bindings.shownResults.value = [{ videoId: 'outdated' }]
    getters.getBackendPreference = 'invidious'
    await nextTick()
    assert.deepEqual(searches, ['query', 'query'], apiUsed)
    assert.deepEqual([...bindings.shownResults.value], [], apiUsed)
  }
})
