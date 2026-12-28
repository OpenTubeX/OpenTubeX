import assert from 'node:assert/strict'
import test from 'node:test'
import { connectNativeCore } from '../helpers/native-core.mjs'

const { default: store } = await import('../../src/renderer/store/index.js')
const { groupsApi } = await import('../../src/nativeCore/api/playlists.js')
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
