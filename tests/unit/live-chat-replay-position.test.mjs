import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { nextTick, reactive } from 'vue'

import {
  createCoalescingPoller,
  parseReplayOffsetMs,
  shouldPrefetchReplay,
  takeDueReplayComments,
} from '../../src/renderer/components/WatchVideoLiveChat/liveChatReplay.js'
import { mountComponent } from '../helpers/mount-component.mjs'
import { loadWatch } from '../helpers/watch.mjs'

async function setup(t, { isReplay = true, ready = true, liveChat, stand, realPolls = false } = {}) {
  const seeks = []
  let polls = 0
  const instance = { seekTo: position => seeks.push(position), is_replay: true, on() {}, once() {}, start() {}, off() {}, stop() {} }
  const { props, bindings: chat, unmount } = await mountComponent('src/renderer/components/WatchVideoLiveChat/WatchVideoLiveChat.vue', {
    props: { currentTime: 10, seekRequest: null, liveChat },
    stand: {
      onMounted() {},
      process: { env: { SUPPORTS_LOCAL_API: true } },
      ...(realPolls ? {} : { requestMoreReplayComments: () => { polls++ } }),
      store: { getters: { getBackendPreference: 'local' } },
      createCoalescingPoller,
      parseReplayOffsetMs,
      shouldPrefetchReplay,
      takeDueReplayComments,
      ...stand,
    },
    load: { shallow: true },
  })
  t.after(unmount)
  chat.isReplay.value = isReplay
  if (ready) chat.liveChatInstance = instance
  chat.comments.push('already visible')
  chat.pendingReplayComments = [{ offsetMs: 12_000, comment: 'next message' }]
  chat.replayFetchedUntilMs = 30_000
  return { chat, props, comments: chat.comments, seeks, instance, polls: () => polls }
}

test('delayed playback updates keep visible chat and release buffered messages', async t => {
  const chat = await setup(t)
  chat.props.currentTime = 18
  await nextTick()
  assert.deepEqual(chat.comments, ['already visible', 'next message'], 'playback must not return chat to its empty enabled message')
  assert.deepEqual(chat.seeks, [])
  assert.equal(chat.polls(), 1)
})

test('an actual seek clears old chat and fetches while paused', async t => {
  const chat = await setup(t)
  // The rounded playback prop need not have changed before seeking fires.
  chat.props.seekRequest = { seconds: 10.2 }
  await nextTick()
  assert.deepEqual(chat.comments, [])
  assert.deepEqual(chat.seeks, [10_200])
  assert.equal(chat.polls(), 1)

  chat.props.currentTime = 10
  await nextTick()
  assert.deepEqual(chat.seeks, [10_200], 'the following time update must not seek again')
})

test('repeated seeks to the same position are delivered', async t => {
  const chat = await setup(t)
  for (let i = 0; i < 2; i++) {
    chat.props.seekRequest = { seconds: 10 }
    await nextTick()
  }
  assert.deepEqual(chat.seeks, [10_000, 10_000])
})

test('a seek and time update in the same render use the precise seek position', async t => {
  const chat = await setup(t)
  chat.props.currentTime = 600
  chat.props.seekRequest = { seconds: 600.25 }
  await nextTick()
  assert.deepEqual(chat.comments, [])
  assert.deepEqual(chat.seeks, [600_250])
  assert.equal(chat.polls(), 1)
})

test('live chat ignores playback updates and seeks', async t => {
  const chat = await setup(t, { isReplay: false })
  chat.props.currentTime = 600
  chat.props.seekRequest = { seconds: 600 }
  await nextTick()
  assert.deepEqual(chat.comments, ['already visible'])
  assert.deepEqual(chat.seeks, [])
  assert.equal(chat.polls(), 0)
})

test('the Watch seeking handler forwards the player position even before loading completes', async t => {
  const { methods: { handlePlayerSeeking } } = await loadWatch()
  const chat = await setup(t)
  const watchState = {
    customShortsPlayerActive: false,
    $refs: { player: { getCurrentTime: () => 42.25 } },
    set liveChatSeekRequest(request) { chat.props.seekRequest = request },
  }
  handlePlayerSeeking.call(watchState)
  await nextTick()
  assert.deepEqual(chat.seeks, [42_250])

  const template = readFileSync(new URL('../../src/renderer/views/Watch/Watch.vue', import.meta.url), 'utf8')
  assert.match(template, /@seeking="handlePlayerSeeking"/)
  assert.match(template, /<watch-video-live-chat\b[^>]*:seek-request="liveChatSeekRequest"/)
})

for (const playbackPosition of [null, 20, 23]) {
  test(`a seek during metadata loading follows the latest position after update ${playbackPosition}`, async t => {
    const info = Promise.withResolvers()
    const chat = await setup(t, { isReplay: false, ready: false, stand: { getLocalVideoInfo: () => info.promise } })
    const loading = chat.chat.getLiveChatLocal()

    chat.props.seekRequest = { seconds: 20.9 }
    await nextTick()
    assert.deepEqual(chat.seeks, [])
    if (playbackPosition !== null) {
      chat.props.currentTime = playbackPosition
      await nextTick()
    }

    info.resolve({ info: { livechat: {}, getLiveChat: () => chat.instance } })
    await loading
    assert.deepEqual(chat.seeks, [playbackPosition === 23 ? 23_000 : 20_900])
  })
}

test('starts the passed chat instance without Vue proxying its private fields', async t => {
  class ChatWithPrivateState {
    #starts = 0

    on() {}
    once() {}
    off() {}
    stop() {}
    start() { this.#starts++ }
    get starts() { return this.#starts }
  }

  const liveChat = new ChatWithPrivateState()
  const { chat } = await setup(t, { ready: false, liveChat: reactive(liveChat) })

  chat.initializeLiveChat()
  assert.equal(liveChat.starts, 1)
})

test('the first messages of a replay show once, also while paused', async t => {
  class LiveChatTextMessage {}
  const action = (id, offsetMs) => ({
    type: 'ReplayChatItemAction',
    video_offset_time_msec: String(offsetMs),
    actions: [{ type: 'AddChatItemAction', item: Object.assign(new LiveChatTextMessage(), { id, is: type => type === 'LiveChatTextMessage' }) }],
  })
  const actions = [action('first', 1000), action('second', 2000)]
  for (const entry of actions) {
    entry.is = type => type === entry.type
    for (const inner of entry.actions) inner.is = type => type === inner.type
  }
  const listeners = new Map()
  const liveChat = {
    is_replay: true,
    on: (event, listener) => listeners.set(event, listener),
    once() {},
    off() {},
    stop() {},
    seekTo() {},
    async pollNext() {},
    // Like youtubei.js, which passes the first batch to `start`, and then emits each of its messages
    start() {
      listeners.get('start')({ actions })
      for (const entry of actions) listeners.get('chat-update')(entry)
    },
  }
  const { chat, props } = await setup(t, {
    ready: false,
    realPolls: true,
    liveChat,
    stand: {
      YTNodes: Object.fromEntries(['ReplayChatItemAction', 'AddChatItemAction', 'LiveChatTextMessage', 'LiveChatPaidMessage'].map(name => [name, name])),
      parseLiveChatComment: item => item.id,
    },
  })
  chat.comments.length = 0
  chat.pendingReplayComments = []
  chat.replayFetchedUntilMs = 0
  chat.initializeLiveChat()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual([...chat.comments], ['first', 'second'])
  props.currentTime = 11
  await nextTick()
  assert.deepEqual([...chat.comments], ['first', 'second'])
})
