import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createContext, runInContext } from 'node:vm'
import { nextTick, shallowReactive } from 'vue'
import { takeDueReplayComments } from '../../src/renderer/components/WatchVideoLiveChat/liveChatReplay.js'

const source = readFileSync(new URL('../../src/renderer/components/WatchVideoLiveChat/WatchVideoLiveChat.vue', import.meta.url), 'utf8')
function functionSource(name) {
  const start = source.indexOf(`function ${name}(`)
  return source.slice(start, source.indexOf('\n}\n', start) + 3)
}

function setup(count = 150) {
  let scrolls = 0
  let now = 1000
  const frames = []
  const timers = []
  const context = createContext({
    nextTick,
    takeDueReplayComments,
    comments: shallowReactive([]),
    superChatComments: [],
    superChatTimers: new Set(),
    removeFromSuperChat: () => {},
    pendingReplayComments: Array.from({ length: count }, (_, id) => ({ offsetMs: 1000, comment: { id } })),
    pendingLiveComments: [],
    liveCommentFrame: null,
    liveCommentTimer: null,
    lastLiveFlushAt: 0,
    LIVE_CHAT_BATCH_INTERVAL_MS: 120,
    LIVE_CHAT_READBACK_BATCH_INTERVAL_MS: 500,
    props: { currentTime: 1 },
    stayAtBottom: true,
    isUnmounted: false,
    liveEdgeScrollFrame: null,
    performance: { now: () => now },
    document: { hidden: false },
    isAppHidden: () => false,
    isRendered: () => true,
    requestAnimationFrame: callback => frames.push(callback),
    cancelAnimationFrame: () => {},
    setTimeout: (callback, delay) => {
      const entry = { callback, delay, cancelled: false }
      timers.push(entry)
      return entry
    },
    clearTimeout: entry => { if (entry) entry.cancelled = true },
    isLoading: { value: false },
    commentsRef: { value: null },
    MAX_LIVE_CHAT_COMMENTS: 150,
    MAX_LIVE_CHAT_READBACK_COMMENTS: 500,
    scrollToBottom: () => { scrolls++ },
  })
  for (const name of [
    'isChatHidden',
    'scheduleLiveCommentFlush',
    'flushPendingLiveComments',
    'recordSuperChat',
    'queueLiveComment',
    'scheduleLiveEdgeScroll',
    'pushComments',
    'trimLiveChatComments',
    'deliverComments',
    'releaseReplayComments'
  ]) {
    runInContext(functionSource(name), context)
  }
  return {
    context,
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
  const chat = setup()
  runInContext('releaseReplayComments()', chat.context)
  await chat.frame()
  assert.equal(chat.context.comments.length, 150)
  assert.equal(chat.scrolls(), 1)
})

test('live bursts coalesce on the batch interval while quiet messages flush on the next frame', async () => {
  const chat = setup(0)
  // First message after idle flushes on the next animation frame without a delay timer.
  runInContext('queueLiveComment({ id: 1 })', chat.context)
  assert.equal(chat.timers.length, 0)
  await chat.frame()
  assert.deepEqual(chat.context.comments.map(comment => comment.id), [1])

  // Messages arriving right after coalesce behind one batch timer instead of flushing every message.
  chat.advance(20)
  runInContext('queueLiveComment({ id: 2 }); queueLiveComment({ id: 3 }); queueLiveComment({ id: 4 })', chat.context)
  assert.equal(chat.timers.length, 1)
  assert.equal(chat.timers[0].delay, 100)
  await chat.frame()
  assert.deepEqual(chat.context.comments.map(comment => comment.id), [1])

  chat.advance(100)
  chat.runTimers()
  await chat.frame()
  assert.deepEqual(chat.context.comments.map(comment => comment.id), [1, 2, 3, 4])
})

test('queued Super Chats enter the ticker immediately without duplicating on flush', async () => {
  const chat = setup(0)
  chat.context.commentsRef.value = {}
  chat.context.isRendered = () => false
  runInContext('queueLiveComment({ id: "sc-1", superChat: { amount: "$5" } })', chat.context)
  assert.equal(chat.context.superChatComments.length, 1)
  assert.equal(chat.context.comments.length, 0)

  chat.context.isRendered = () => true
  runInContext('flushPendingLiveComments()', chat.context)
  assert.equal(chat.context.superChatComments.length, 1)
  assert.equal(chat.context.comments.length, 1)
})

for (const change of ['stayAtBottom = false']) {
  test(`queued following respects ${change}`, async () => {
    const chat = setup()
    runInContext(`releaseReplayComments(); ${change}`, chat.context)
    await chat.frame()
    assert.equal(chat.scrolls(), 0)
  })
}

test('later batches still follow and retain the bounded history', async () => {
  const chat = setup(300)
  runInContext('releaseReplayComments()', chat.context)
  await chat.frame()
  runInContext('pushComments([{ id: 300 }])', chat.context)
  await chat.frame()
  assert.equal(chat.context.comments.length, 150)
  assert.equal(chat.context.comments[0].id, 151)
  assert.equal(chat.scrolls(), 2)
})
