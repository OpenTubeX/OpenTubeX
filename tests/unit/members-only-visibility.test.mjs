import assert from 'node:assert/strict'
import test from 'node:test'
import { Parser, YTNodes } from 'youtubei.js'
import { createStore } from 'vuex'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../src/renderer/helpers/restricted-playback.js'
import { loadModule } from '../helpers/load-module.mjs'
import { loadLocalApi } from '../helpers/local-api.mjs'

const { isVideoHiddenByPreferences } = await loadModule('src/renderer/helpers/subscriptionFilters.js', { isOnAiSlopList: () => false }, { shallow: true })

async function membersOnlyStore(authMode) {
  const { default: profiles } = await loadModule('src/renderer/store/modules/profiles.js', {
    hasConfiguredRestrictedPlaybackAuthentication: getters => hasConfiguredRestrictedPlaybackAuthentication(getters, true, false),
  }, { modules: { 'src/renderer/store/modules/settings.js': {} } })
  const settings = {
    state: { authMode },
    getters: {
      getYtDlpPlaybackAuthMode: state => state.authMode,
      getYtDlpPlaybackCookiesPath: () => '/fixture/cookies.txt',
      getYtDlpPlaybackCookiesBrowser: () => '',
    },
    mutations: { setAuthMode(state, value) { state.authMode = value } },
  }
  const store = createStore({ modules: { profiles, settings } })
  store.commit('setProfileList', [
    { _id: 'allChannels', name: 'All Channels', subscriptions: [{ id: 'shown', showMembersOnly: true }, { id: 'subscribed' }] },
    { _id: 'work', name: 'Work', subscriptions: [{ id: 'subscribed' }] },
  ])
  store.commit('setActiveProfile', 'work')
  return store
}

test('shows members-only videos only for subscriptions that enable them once playback can authenticate', async () => {
  const store = await membersOnlyStore('none')
  assert.deepEqual([...store.getters.getMembersOnlyChannelIdSet], [])

  store.commit('setAuthMode', 'file')
  assert.deepEqual([...store.getters.getMembersOnlyChannelIdSet], ['shown'])
})

test('hides members-only videos from channels without the subscription setting', () => {
  const membersOnlyChannelIds = new Set(['shown'])
  const isHidden = video => isVideoHiddenByPreferences({ title: 'Video', ...video }, { membersOnlyChannelIds })

  assert.equal(isHidden({ authorId: 'shown', isMembersOnly: true }), false)
  assert.equal(isHidden({ authorId: 'subscribed', isMembersOnly: true }), true)
  assert.equal(isHidden({ authorId: 'unsubscribed', isMembersOnly: true }), true)
  assert.equal(isHidden({ authorId: 'unsubscribed' }), false)
  assert.equal(isHidden({ authorId: null, isMembersOnly: true, collaborators: [{ id: 'shown' }, { id: 'guest' }] }), false)
  // Lists of the user's own videos opt out of the filter
  assert.equal(isVideoHiddenByPreferences({ authorId: 'unsubscribed', isMembersOnly: true }), false)
})

test('marks members-only compact watch-next videos', async () => {
  const { parseLocalWatchNextVideo } = await loadLocalApi()
  const compactVideo = badges => Parser.parseItem({
    compactVideoRenderer: {
      videoId: 'abcdefghijk',
      title: { simpleText: 'Title' },
      longBylineText: { runs: [{ text: 'Channel', navigationEndpoint: { browseEndpoint: { browseId: 'UCchannel' } } }] },
      badges
    }
  }, YTNodes.CompactVideo)

  assert.equal(parseLocalWatchNextVideo(compactVideo([
    { metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_MEMBERS_ONLY', label: 'Members only' } }
  ])).isMembersOnly, true)
  assert.equal(parseLocalWatchNextVideo(compactVideo([])).isMembersOnly, false)
})
