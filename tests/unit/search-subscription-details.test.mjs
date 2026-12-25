import assert from 'node:assert/strict'
import test from 'node:test'
import { getProfileWithUpdatedSubscriptionDetails } from '../../src/renderer/helpers/subscription-profile-details.js'
import { setUpComponent } from '../helpers/mount-component.mjs'

const game = { type: 'channel', dataSource: 'local', isGame: true, id: 'game-category', name: 'Example Game', thumbnail: 'https://example.com/game.png' }
const channel = { type: 'channel', dataSource: 'local', id: 'UCaaaaaaaaaaaaaaaaaaaaaa', name: 'Localized Channel', thumbnail: 'https://example.com/channel.png' }

async function refreshSubscriptions(results, preference) {
  let profile = { subscriptions: results.map(result => ({ id: result.id, name: 'Saved Name', thumbnail: '' })) }
  const store = {
    getters: {
      getAvoidTranslation: preference,
      getSubscribedChannelIdSet: new Set(profile.subscriptions.map(subscription => subscription.id))
    },
    dispatch(action, payload) {
      const updates = action === 'batchUpdateSubscriptionDetails' ? payload : [payload]
      profile = getProfileWithUpdatedSubscriptionDetails(profile, updates) ?? profile
    }
  }
  const { updateSubscriptionDetails } = await setUpComponent('src/renderer/views/SearchPage/SearchPage.vue', { stand: { store } })
  updateSubscriptionDetails(results)
  return profile.subscriptions
}

for (const preference of ['entire_app', 'disabled']) {
  test(`refreshes saved game names with untranslated text ${preference}`, async () => {
    const [subscription] = await refreshSubscriptions([game], preference)
    assert.equal(subscription.name, 'Example Game')
    assert.equal(subscription.thumbnail, game.thumbnail)
  })
}

test('preserves ordinary channel names while their original-name lookup is pending', async () => {
  const [subscription] = await refreshSubscriptions([channel], 'entire_app')
  assert.equal(subscription.name, 'Saved Name')
  assert.equal(subscription.thumbnail, channel.thumbnail)
})

test('refreshes game names and preserves ordinary names in a mixed search batch', async () => {
  const subscriptions = await refreshSubscriptions([game, channel], 'entire_app')
  assert.deepEqual(subscriptions.map(({ name }) => name), ['Example Game', 'Saved Name'])
})

test('refreshes channel names from results without avatars', async () => {
  // Yattee servers can return channels without avatars
  const result = { type: 'channel', id: 'UCbbbbbbbbbbbbbbbbbbbbbb', authorId: 'UCbbbbbbbbbbbbbbbbbbbbbb', author: 'Yattee Channel', authorThumbnails: [] }
  const [subscription] = await refreshSubscriptions([result], 'disabled')
  assert.equal(subscription.name, 'Yattee Channel')
  assert.equal(subscription.thumbnail, '')
})
