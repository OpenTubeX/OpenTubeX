import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { createTwitchLiveAutoplay } from '../../src/main/twitchLiveAutoplay.js'

const CHANNEL = { id: '1001', login: 'streamer' }
const OTHER = { id: '1002', login: 'other' }

/**
 * @param {string} channelId
 * @param {string} id
 */
function stream(channelId, id) {
  return { platform: 'twitch', channelId, id, title: id, isLive: true }
}

async function setup(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'twitch-autoplay-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  /** @type {Map<string, { login: string, streamId: string, state: 'playing' | 'shown' | 'redundant' | 'unloaded' | 'gone' }>} */
  const tabs = new Map()
  const opened = []
  let nextId = 0
  const create = () => createTwitchLiveAutoplay({
    file: path.join(directory, 'twitch-live-autoplay.json'),
    tabs: {
      async open(login, streamId) {
        const id = `tab-${++nextId}`
        tabs.set(id, { login, streamId, state: 'playing' })
        opened.push(streamId)
        return id
      },
      getState: (tabId, streamId) => {
        const tab = tabs.get(tabId)
        if (!tab) return 'closed'
        if (tab.state === 'gone') tabs.delete(tabId)
        return tab.streamId === streamId ? tab.state : 'shown'
      },
      close: tabId => {
        const tab = tabs.get(tabId)
        // The user opened it while it closed
        if (tab?.takenOver) {
          tab.state = 'shown'
          return false
        }
        tabs.delete(tabId)
        return true
      }
    }
  })
  const playingStreams = () => [...tabs.values()].filter(tab => tab.state === 'playing').map(tab => tab.streamId)
  return { tabs, opened, create, playingStreams }
}

test('plays each stream of the chosen channels once, and closes its tab when it ends', async t => {
  const { tabs, opened, create, playingStreams } = await setup(t)
  const autoplay = create()

  // The other channel isn't chosen, and only streams together with this one
  await autoplay.update([stream(CHANNEL.id, 's1'), stream(OTHER.id, 'o1')], [CHANNEL])
  assert.deepEqual(playingStreams(), ['s1'])
  const [tabId] = tabs.keys()
  assert.equal(autoplay.findTab(CHANNEL.login), tabId)
  assert.equal(autoplay.findTab(OTHER.login), null)

  // Later checks keep the tab that plays it
  await autoplay.update([stream(CHANNEL.id, 's1')], [CHANNEL])
  assert.deepEqual(opened, ['s1'])

  // An unloaded tab, such as after the renderer crashed, makes way for a new one
  tabs.get(tabId).state = 'unloaded'
  await autoplay.update([stream(CHANNEL.id, 's1')], [CHANNEL])
  assert.equal(tabs.has(tabId), false)
  assert.deepEqual(opened, ['s1', 's1'])

  // The stream ended
  await autoplay.update([], [CHANNEL])
  assert.deepEqual(playingStreams(), [])
  assert.equal(autoplay.findTab(CHANNEL.login), null)

  // The next one plays again, until the user stops choosing the channel
  await autoplay.update([stream(CHANNEL.id, 's2')], [CHANNEL])
  assert.deepEqual(playingStreams(), ['s2'])
  await autoplay.setChannels([])
  assert.deepEqual(playingStreams(), [])
  await autoplay.update([stream(CHANNEL.id, 's2')], [])
  assert.deepEqual(opened, ['s1', 's1', 's2'])

  // A tab the user opens while it closes stays theirs, and its stream doesn't play again
  await autoplay.update([stream(CHANNEL.id, 's3')], [CHANNEL])
  const takenOverTab = [...tabs.values()].find(tab => tab.streamId === 's3')
  takenOverTab.takenOver = true
  await autoplay.setChannels([])
  assert.equal(takenOverTab.state, 'shown')
  await autoplay.update([stream(CHANNEL.id, 's3')], [CHANNEL])
  assert.deepEqual(opened, ['s1', 's1', 's2', 's3'])
})

test('never plays a stream again whose tab the user closed or opened, also after a restart', async t => {
  const { tabs, opened, create, playingStreams } = await setup(t)
  let autoplay = create()

  await autoplay.update([stream(CHANNEL.id, 's1'), stream(OTHER.id, 'o1')], [CHANNEL, OTHER])
  const tabIds = new Map([...tabs].map(([id, tab]) => [tab.streamId, id]))
  // The user closes one tab and opens the other, which makes it theirs
  tabs.delete(tabIds.get('s1'))
  tabs.get(tabIds.get('o1')).state = 'shown'

  await autoplay.update([stream(CHANNEL.id, 's1'), stream(OTHER.id, 'o1')], [CHANNEL, OTHER])
  // Neither a check that misses a stream nor turning a channel off for a while forgets it
  await autoplay.update([stream(OTHER.id, 'o1')], [CHANNEL, OTHER])
  await autoplay.update([stream(CHANNEL.id, 's1')], [OTHER])
  autoplay = create()
  await autoplay.update([stream(CHANNEL.id, 's1'), stream(OTHER.id, 'o1')], [CHANNEL, OTHER])
  assert.deepEqual(opened, ['s1', 'o1'])
  assert.equal(autoplay.findTab(OTHER.login), null)

  // The opened tab stays the user's when its stream ends
  await autoplay.update([], [CHANNEL, OTHER])
  assert.equal(tabs.get(tabIds.get('o1'))?.state, 'shown')

  // The channels' next streams play again
  await autoplay.update([stream(CHANNEL.id, 's2'), stream(OTHER.id, 'o2')], [CHANNEL, OTHER])
  assert.deepEqual(playingStreams().sort(), ['o2', 's2'])

  // The user opens one of them in another tab, which closes the one that plays it
  const redundantTabId = [...tabs].find(([, tab]) => tab.streamId === 's2')[0]
  tabs.get(redundantTabId).state = 'redundant'
  await autoplay.update([stream(CHANNEL.id, 's2'), stream(OTHER.id, 'o2')], [CHANNEL, OTHER])
  assert.equal(tabs.has(redundantTabId), false)
  assert.deepEqual(playingStreams(), ['o2'])
  assert.deepEqual(opened, ['s1', 'o1', 's2', 'o2'])

  // A tab the user opens, before closing its window, stays the user's
  const shownTabId = [...tabs].find(([, tab]) => tab.streamId === 'o2')[0]
  tabs.get(shownTabId).state = 'shown'
  await autoplay.noteDismissals()
  tabs.get(shownTabId).state = 'gone'
  await autoplay.update([stream(CHANNEL.id, 's2'), stream(OTHER.id, 'o2')], [CHANNEL, OTHER])
  assert.deepEqual(opened, ['s1', 'o1', 's2', 'o2'])

  // A tab the user closes just before the app quits stays closed. One whose
  // window closed, such as at the quit, plays again.
  await autoplay.update([stream(CHANNEL.id, 's3'), stream(OTHER.id, 'o3')], [CHANNEL, OTHER])
  const closedTabId = [...tabs].find(([, tab]) => tab.streamId === 's3')[0]
  tabs.delete(closedTabId)
  await autoplay.stop()
  await autoplay.update([stream(CHANNEL.id, 's3'), stream(OTHER.id, 'o3')], [CHANNEL, OTHER])
  assert.deepEqual(opened, ['s1', 'o1', 's2', 'o2', 's3', 'o3'])
  tabs.clear()
  autoplay = create()
  await autoplay.update([stream(CHANNEL.id, 's3'), stream(OTHER.id, 'o3')], [CHANNEL, OTHER])
  assert.deepEqual(opened, ['s1', 'o1', 's2', 'o2', 's3', 'o3', 'o3'])
  const goneTabId = [...tabs.keys()][0]
  tabs.get(goneTabId).state = 'gone'
  await autoplay.update([stream(CHANNEL.id, 's3'), stream(OTHER.id, 'o3')], [CHANNEL, OTHER])
  assert.deepEqual(opened, ['s1', 'o1', 's2', 'o2', 's3', 'o3', 'o3', 'o3'])
})
