import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, reactive } from 'vue'

import { loadModule } from '../helpers/load-module.mjs'
import { mountComponent } from '../helpers/mount-component.mjs'

test('enabling family friendly results drops searches cached under the other setting', async () => {
  const { sideEffectHandlers } = await loadModule('src/renderer/store/modules/settings.js')
  const commits = []
  sideEffectHandlers.showFamilyFriendlyOnly({ commit: (name, value) => commits.push([name, [...value]]) }, true)
  assert.deepEqual(commits, [['setSessionSearchHistory', []]])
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
