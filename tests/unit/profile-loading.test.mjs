import assert from 'node:assert/strict'
import test from 'node:test'

import { DEFAULT_PROFILE_ICON } from '../../src/renderer/helpers/profileIcons.js'
import { loadDatastoreHandlers } from '../helpers/datastore-handlers.mjs'
import { loadModule } from '../helpers/load-module.mjs'

const mainProfile = {
  _id: 'allChannels',
  name: 'All Channels',
  bgColor: '#558B2F',
  icon: null,
  subscriptions: [{ id: 'channel' }]
}
const secondProfile = { _id: 'second', name: 'Second', icon: { type: 'initial' }, subscriptions: [] }

async function fixture(t, main = mainProfile) {
  const errors = []
  const console = { error: error => errors.push(error) }
  const { db, Profiles: DBProfileHandlers } = await loadDatastoreHandlers(t, { console })
  await db.profiles.insertAsync([main, secondProfile])
  const module = (await loadModule('src/renderer/store/modules/profiles.js', { DBProfileHandlers, console }, { modules: { 'src/renderer/store/modules/settings.js': {} } })).default
  return {
    db,
    module,
    errors,
    load: () => module.actions.grabAllProfiles({
      rootState: { settings: { defaultProfile: 'second' } },
      state: module.state,
      commit: (mutation, value) => module.mutations[mutation](module.state, value)
    })
  }
}

test('persists a null default icon without changing other profile fields', async t => {
  const { db, module, errors, load } = await fixture(t, { ...mainProfile, icon: null })
  const expected = [{ ...mainProfile, icon: DEFAULT_PROFILE_ICON }, secondProfile]
  for (let reload = 0; reload < 2; reload++) {
    assert.equal(await load(), true)
    assert.deepEqual(await db.profiles.findAsync({}), expected)
    assert.deepEqual(structuredClone(module.state.profileList), expected)
  }
  assert.deepEqual(errors, [])
})

for (const icon of [null, { type: 'initial' }, { type: 'icon', value: 'gamepad' }]) {
  test(`default icon repair preserves concurrent subscriptions and icon ${JSON.stringify(icon)}`, async t => {
    const { db, module, load } = await fixture(t)
    const originalUpdate = db.profiles.updateAsync.bind(db.profiles)
    const newerProfile = { ...mainProfile, icon, subscriptions: [{ id: 'new-channel' }] }
    let firstUpdate = true
    db.profiles.updateAsync = async (...args) => {
      if (firstUpdate) {
        firstUpdate = false
        await originalUpdate({ _id: 'allChannels' }, newerProfile)
      }
      return originalUpdate(...args)
    }

    await load()

    const expected = { ...newerProfile, icon: icon ?? DEFAULT_PROFILE_ICON }
    assert.deepEqual(await db.profiles.findOneAsync({ _id: 'allChannels' }), expected)
    assert.deepEqual(structuredClone(module.state.profileList[0]), expected)
  })
}

test('loads existing profiles when persisting the default icon fails', async t => {
  const { db, module, errors, load } = await fixture(t)
  const writeError = new Error('Profile write failed')
  db.profiles.updateAsync = async () => { throw writeError }

  assert.equal(await load(), true)
  assert.deepEqual(structuredClone(module.state.profileList), [
    { ...mainProfile, icon: DEFAULT_PROFILE_ICON }, secondProfile
  ])
  assert.equal(module.state.activeProfile, 'second')
  assert.deepEqual(errors, [writeError])
})

// Other windows and server sync delete profiles without going through the
// profile editor, which used to be the only path that switched profiles.
test('deleting the active profile falls back to the main profile', async t => {
  const { module, load } = await fixture(t)
  await load()
  assert.equal(module.state.activeProfile, 'second')

  module.mutations.removeProfileFromList(module.state, 'second')

  assert.equal(module.state.activeProfile, 'allChannels')
  assert.equal(module.getters.getActiveProfile(module.state)._id, 'allChannels')
})

test('deleting another profile keeps the active profile', async t => {
  const { module, load } = await fixture(t)
  await load()
  module.mutations.addProfileToList(module.state, { _id: 'third', name: 'Third', subscriptions: [] })

  module.mutations.removeProfileFromList(module.state, 'third')

  assert.equal(module.state.activeProfile, 'second')
})
