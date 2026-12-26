import assert from 'node:assert/strict'
import test from 'node:test'
import { createStore } from 'vuex'

import { loadModule } from '../helpers/load-module.mjs'
import { setUpComponent } from '../helpers/mount-component.mjs'

test('100 subscribe buttons share one scan of the active profile subscriptions', async () => {
  const { default: profiles } = await loadModule('src/renderer/store/modules/profiles.js', {
    MAIN_PROFILE_ID: 'allChannels', THEME_BG_COLOR: '#000000', THEME_TEXT_COLOR: '#ffffff', DEFAULT_PROFILE_ICON: {},
  }, { shallow: true })
  const store = createStore(profiles)
  let reads = 0
  const subscriptions = Array.from({ length: 2000 }, (_, index) => ({
    get id() { reads++; return `channel-${index}` },
    name: `Channel ${index}`,
  }))
  store.commit('setProfileList', [
    { _id: 'allChannels', name: 'All Channels', subscriptions: [] },
    { _id: 'work', name: 'Work', subscriptions },
  ])
  store.commit('setActiveProfile', 'work')

  const buttons = []
  for (let index = 0; index < 100; index++) {
    const { isSubscribed } = await setUpComponent('src/renderer/components/FtSubscribeButton/FtSubscribeButton.vue', {
      props: { channelId: index % 2 === 0 ? `channel-${index}` : `missing-${index}` },
      stand: { store },
    })
    buttons.push(isSubscribed)
  }

  assert.deepEqual(buttons.map(button => button.value), buttons.map((_, index) => index % 2 === 0))
  assert.equal(reads, 2000)

  store.commit('addChannelToProfiles', { channel: { id: 'missing-1', name: 'Added' }, profileIds: ['work'] })
  const readsBeforeButtons = reads
  assert.deepEqual(buttons.map(button => button.value), buttons.map((_, index) => index % 2 === 0 || index === 1))
  assert.equal(reads - readsBeforeButtons, 2000, 'all buttons must share the one recomputed id set')
})
