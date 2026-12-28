import assert from 'node:assert/strict'
import test from 'node:test'
import { changedSettings, CHANNEL, PLAYLIST, PROFILE } from '../helpers/changed-settings.mjs'
import { connectNativeCore } from '../helpers/native-core.mjs'

class MessageEvent extends Event {
  constructor(type, { data }) {
    super(type)
    // As between threads, neither side can change what the other has.
    this.data = structuredClone(data)
  }
}

/** The processing worker, in the thread of the test. */
globalThis.Worker = class extends EventTarget {
  #page = Object.assign(new EventTarget(), {
    postMessage: data => this.dispatchEvent(new MessageEvent('message', { data })),
  })

  #ready = (globalThis.self = this.#page, import('../../src/renderer/helpers/background-job-worker.js'))

  async postMessage(data) {
    await this.#ready
    this.#page.dispatchEvent(new MessageEvent('message', { data }))
  }

  terminate() {}
}

const { fetch } = globalThis
globalThis.fetch = window.fetch = async url => String(url).startsWith('data:') ? fetch(url) : Response.json([])

const { snapshot } = await import('../../src/nativeCore/api/settings.js')
const { DBSettingHandlers } = await import('../../src/datastores/handlers/index.js')
const { createUnifiedBackup } = await import('../../src/renderer/helpers/unifiedBackup.js')
const { default: store } = await import('../../src/renderer/store/index.js')

test('importing a backup saves and shows the value of every setting that it holds', async () => {
  const core = await connectNativeCore()
  await core.call('start')
  const settings = changedSettings()
  const own = { baseTheme: 'dracula', navigationItems: ['home', 'history'], defaultQuality: '480' }
  const backup = createUnifiedBackup({
    settings: { ...settings, profileSettings: { [PROFILE]: own } },
    profiles: [{ _id: PROFILE, name: 'Work', bgColor: '#000000', textColor: '#ffffff', subscriptions: [{ id: CHANNEL, name: 'Channel', thumbnail: null }] }],
    playlists: [{ _id: PLAYLIST, playlistName: 'Example', videos: [] }],
  })
  const file = { name: 'backup.zip', uri: `data:application/zip;base64,${Buffer.from(await backup.arrayBuffer()).toString('base64')}` }
  const { sections } = await core.call('settings.openBackup', { file })
  assert.equal(await core.call('settings.importBackup', { sections: sections.map(({ value }) => value) }), true)

  const pick = values => Object.fromEntries(Object.keys(settings).map(id => [id, values[id]]))
  const saved = Object.fromEntries((await DBSettingHandlers.find()).map(({ _id, value }) => [_id, value]))
  // What the app shows, which it learns only from the events.
  const shown = Object.assign({}, ...core.events.filter(({ event }) => event === 'settingsChanged').map(({ data }) => data))
  assert.deepEqual(pick(saved), settings)
  assert.deepEqual(pick(shown), settings)
  // What the next start sends.
  assert.deepEqual(pick(JSON.parse(JSON.stringify(snapshot()))), settings)
  assert.deepEqual({ ...store.getters.getProfileOwnSettings(PROFILE) }, own)
})
