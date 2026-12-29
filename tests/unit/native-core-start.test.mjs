import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/native-core.mjs'

const { start } = await import('../../src/nativeCore/boot.js')
const { default: store } = await import('../../src/renderer/store/index.js')
const { getDataScope } = await import('../../src/datastores/handlers/dataScope.js')
const { DBProfileHandlers, DBSettingHandlers } = await import('../../src/datastores/handlers/index.js')

globalThis.fetch = window.fetch = async () => Response.json([])

test('a page that replaces another one goes on in its profile and data', async () => {
  await DBSettingHandlers.upsert('defaultProfile', 'allChannels')
  await DBSettingHandlers.upsert('defaultInvidiousInstance', 'https://invidious.example')
  for (const [_id, separate] of [['allChannels', false], ['work', true]]) {
    await DBProfileHandlers.create({ _id, name: _id, bgColor: '#000000', textColor: '#ffffff', subscriptions: [], ...(separate && { separate }) })
  }
  await start({ profile: 'work' })
  assert.equal(store.getters.getActiveProfile._id, 'work')
  assert.equal(getDataScope(), 'work')
})
