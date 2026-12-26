import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, shallowRef } from 'vue'
import { takeDueReplayComments } from '../../src/renderer/components/WatchVideoLiveChat/liveChatReplay.js'
import { inert, loadModule } from '../helpers/load-module.mjs'
import { setUpComponent } from '../helpers/mount-component.mjs'

async function setup(count = 150) {
  let scrolls = 0
  let now = 1000
  let rendered = true
  const frames = []
  const timers = []
  const pace = (callback, delay) => {
    const entry = { callback, delay, cancelled: false }
    timers.push(entry)
    return entry
  }
  const { MAX_LIVE_CHAT_ROWS, useLiveChatList } = await loadModule('src/renderer/composables/useLiveChatList.js', {
    document: inert,
    isAppHidden: () => false,
    isRendered: () => rendered,
    scrollOverlayToEnd: () => { scrolls++ },
    performance: { now: () => now },
    requestAnimationFrame: callback => frames.push(callback),
    cancelAnimationFrame: () => {},
    setTimeout: pace,
    clearTimeout: entry => { if (entry) entry.cancelled = true },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
  }, { shallow: true, reuse: true })
  const chat = await setUpComponent('src/renderer/components/WatchVideoLiveChat/WatchVideoLiveChat.vue', {
    props: { currentTime: 1 },
    stand: {
      MAX_LIVE_CHAT_ROWS,
      useLiveChatList,
      takeDueReplayComments,
      commentsRef: shallowRef({ scrollHeight: 1000, clientHeight: 100 }),
      commentListRef: shallowRef({}),
      setTimeout: pace,
    },
  })
  chat.isLoading.value = false
  chat.pendingReplayComments = Array.from({ length: count }, (_, id) => ({ offsetMs: 1000, comment: { id } }))
  return {
    chat,
    list: chat.liveChatList,
    setRendered: value => { rendered = value },
    scrolls: () => scrolls,
    advance: ms => { now += ms },
    timers,
    frame: async () => {
      await nextTick()
      for (const callback of frames.splice(0)) callback()
    },
    runTimers: () => {
      for (const entry of timers.splice(0)) {
        if (!entry.cancelled) entry.callback()
      }
    }
  }
}

test('a replay burst performs one scroll correction after rendering', async () => {
  const live = await setup()
  live.chat.releaseReplayComments()
  await live.frame()
  assert.equal(live.chat.comments.length, 150)
  assert.equal(live.scrolls(), 1)
})

test('live bursts coalesce on the batch interval while quiet messages flush on the next frame', async () => {
  const live = await setup(0)
  // First message after idle flushes on the next animation frame without a delay timer.
  live.chat.queueLiveComment({ id: 1 })
  assert.equal(live.timers.length, 0)
  await live.frame()
  assert.deepEqual(live.chat.comments.map(comment => comment.id), [1])

  // Messages arriving right after coalesce behind one batch timer instead of flushing every message.
  live.advance(20)
  live.chat.queueLiveComment({ id: 2 })
  live.chat.queueLiveComment({ id: 3 })
  live.chat.queueLiveComment({ id: 4 })
  assert.equal(live.timers.length, 1)
  assert.equal(live.timers[0].delay, 100)
  await live.frame()
  assert.deepEqual(live.chat.comments.map(comment => comment.id), [1])

  live.advance(100)
  live.runTimers()
  await live.frame()
  assert.deepEqual(live.chat.comments.map(comment => comment.id), [1, 2, 3, 4])
})

test('queued Super Chats enter the ticker immediately without duplicating on flush', async () => {
  const live = await setup(0)
  live.setRendered(false)
  live.chat.queueLiveComment({ id: 'sc-1', superChat: { amount: '$5' } })
  await live.frame()
  assert.equal(live.chat.superChatComments.length, 1)
  assert.equal(live.chat.comments.length, 0)

  live.setRendered(true)
  live.list.scheduleFlush(true)
  await live.frame()
  assert.equal(live.chat.superChatComments.length, 1)
  assert.equal(live.chat.comments.length, 1)
})

test('queued following respects leaving the live edge', async () => {
  const live = await setup()
  live.chat.releaseReplayComments()
  live.list.stayAtEnd = false
  await live.frame()
  assert.equal(live.scrolls(), 0)
})

test('later batches still follow and retain the bounded history', async () => {
  const live = await setup(300)
  live.chat.releaseReplayComments()
  await live.frame()
  live.chat.pushComments([{ id: 300 }])
  await live.frame()
  assert.equal(live.chat.comments.length, 150)
  assert.equal(live.chat.comments[0].id, 151)
  assert.equal(live.scrolls(), 2)
})

test('only input toward older messages leaves the live edge', async () => {
  const live = await setup(0)
  // At the live edge these scroll nothing, so no scroll event would offer Scroll to Bottom.
  live.list.handleWheel({ deltaY: 100 })
  live.list.handleWheel({ deltaY: 0 })
  for (const key of ['ArrowDown', 'PageDown', 'End', ' ']) live.list.handleScrollKeydown({ key })
  assert.equal(live.list.stayAtEnd, true)
  assert.equal(live.list.showScrollToBottom.value, false)

  live.list.handleScrollKeydown({ key: ' ', shiftKey: true })
  assert.equal(live.list.stayAtEnd, false)
  // It offers the way back even if the input moves nothing.
  assert.equal(live.list.showScrollToBottom.value, true)
  live.list.returnToLiveEdge()
  live.list.handleWheel({ deltaY: -100 })
  assert.equal(live.list.stayAtEnd, false)
})
