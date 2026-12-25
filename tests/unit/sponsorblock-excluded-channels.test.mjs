import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick } from 'vue'

import { mountComponent } from '../helpers/mount-component.mjs'

const YOUTUBE_CHANNEL = `UC${'a'.repeat(22)}`

test('excluded channels only ask YouTube for names, and only while their tags show', async () => {
  const lookups = new Map()
  const { bindings, unmount } = await mountComponent('src/renderer/components/Settings/AddOns/SponsorBlockSettings.vue', {
    stand: {
      store: {
        getters: {
          getUseSponsorBlock: true,
          getBackendPreference: 'local',
          getBackendFallback: false,
          getSubscribedChannelsById: new Map(),
          // An imported settings file can name channels of other platforms
          getSponsorBlockChannelWhitelist: ['odysee:placeholder#1', 'peertube:https://example.test/c/placeholder', YOUTUBE_CHANNEL],
        },
        dispatch() {},
      },
      fetchChannelInfo: async (id, _options, { isWanted }) => {
        lookups.set(id, isWanted)
        return null
      },
      getCachedChannelInfo: () => null,
    },
  })

  assert.deepEqual([...lookups.keys()], [YOUTUBE_CHANNEL])
  const isWanted = lookups.get(YOUTUBE_CHANNEL)
  assert.equal(isWanted(), true)
  bindings.showSponsorBlockChannels.value = false
  await nextTick()
  assert.equal(isWanted(), false)
  bindings.showSponsorBlockChannels.value = true
  assert.equal(isWanted(), true)
  unmount()
  assert.equal(isWanted(), false)
})
