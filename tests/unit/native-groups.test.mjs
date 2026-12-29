import assert from 'node:assert/strict'
import test from 'node:test'
import { connectNativeCore } from '../helpers/native-core.mjs'

const { default: store } = await import('../../src/renderer/store/index.js')
const { groupsApi } = await import('../../src/nativeCore/api/playlists.js')
const { libraryApi, librarySlices } = await import('../../src/nativeCore/api/library.js')
const { confirmUnsubscription } = await import('../../src/renderer/helpers/contextMenuPrompts.js')
const core = await connectNativeCore(groupsApi)

test('saving what the editor of a group started with keeps its icon', async () => {
  await store.dispatch('grabAllProfiles', 'All Channels')
  for (const [kind, getter] of [['subscription', 'getSubscriptionGroupList'], ['playlist', 'getPlaylistGroupList']]) {
    for (const icon of ['bookmark', 'emoji:🎵']) {
      const id = await core.call('groups.save', { kind, name: 'Music', icon })
      const icons = () => store.getters[getter].find(group => group.id === id).icon
      const saved = structuredClone(icons())
      const editor = await core.call('groups.edit', { kind, id })
      await core.call('groups.save', { kind, id, name: 'Renamed', icon: editor.icon })
      assert.ok(saved)
      assert.deepEqual(icons(), saved, `${kind} ${icon}`)
    }
  }
})

test('an answer to a question that another one replaced does not answer the new one', async () => {
  await store.dispatch('updateUnsubscriptionPopupStatus', true)
  const current = librarySlices['prompt.current']
  const first = confirmUnsubscription('Unsubscribe from A?')
  const { id: firstId } = current()
  const second = confirmUnsubscription('Unsubscribe from B?')
  assert.equal(await first, false)
  libraryApi['prompt.answer']({ kind: 'confirm', id: firstId, confirmed: true })
  assert.equal(current()?.message, 'Unsubscribe from B?')
  libraryApi['prompt.answer']({ kind: 'confirm', id: current().id, confirmed: true })
  assert.equal(await second, true)
  assert.equal(current(), null)
})
