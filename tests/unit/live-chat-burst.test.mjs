import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createContext, runInContext } from 'node:vm'
import { nextTick, ref, shallowReactive, toValue, watch } from 'vue'
import { takeDueReplayComments } from '../../src/renderer/components/WatchVideoLiveChat/liveChatReplay.js'

const source = readFileSync(new URL('../../src/renderer/components/WatchVideoLiveChat/WatchVideoLiveChat.vue', import.meta.url), 'utf8')
function functionSource(name) {
  const start = source.indexOf(`function ${name}(`)
  return source.slice(start, source.indexOf('\n}\n', start) + 3)
}
// The composable without its imports, which the harness provides.
const composableSource = readFileSync(new URL('../../src/renderer/composables/useLiveChatList.js', import.meta.url), 'utf8')
  .replaceAll(/^import .*$/gm, '')
  .replaceAll(/^export /gm, '')

function setup(count = 150) {
  let scrolls = 0
  let now = 1000
  let rendered = true
  const frames = []
  const timers = []
  const stubs = {
    inject: () => null,
    nextTick,
    onBeforeUnmount: () => {},
    onMounted: () => {},
    ref,
    toValue,
    watch,
    isAppHidden: () => false,
    isRendered: () => rendered,
    clampOverlayScrollTop: () => {},
    restoreOverlayScrollTop: () => {},
    scrollOverlayToEnd: () => { scrolls++ },
    tabPresentedKey: Symbol('tab-presented'),
    performance: { now: () => now },
    requestAnimationFrame: callback => frames.push(callback),
    cancelAnimationFrame: () => {},
    setTimeout: (callback, delay) => {
      const entry = { callback, delay, cancelled: false }
      timers.push(entry)
      return entry
    },
    clearTimeout: entry => { if (entry) entry.cancelled = true },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    }
  }
  const names = Object.keys(stubs)
  const { useLiveChatList } = new Function(...names, `${composableSource}\nreturn { useLiveChatList }`)(
    ...names.map(name => stubs[name])
  )
  const context = createContext({
    nextTick,
    takeDueReplayComments,
    comments: shallowReactive([]),
    superChatComments: [],
    superChatTimers: new Set(),
    removeFromSuperChat: () => {},
    pendingReplayComments: Array.from({ length: count }, (_, id) => ({ offsetMs: 1000, comment: { id } })),
    props: { currentTime: 1 },
    setTimeout: stubs.setTimeout,
    isLoading: { value: false },
    autoTranslateChat: { value: false }
  })
  context.liveChatList = useLiveChatList({
    scroller: ref({ scrollHeight: 1000, clientHeight: 100 }),
    content: ref({}),
    deliver: batch => context.pushComments(batch)
  })
  for (const name of [
    'recordSuperChat',
    'queueLiveComment',
    'pushComments',
    'deliverComments',
    'releaseReplayComments'
  ]) {
    runInContext(functionSource(name), context)
  }
  return {
    context,
    list: context.liveChatList,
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
  chat.setRendered(false)
  runInContext('queueLiveComment({ id: "sc-1", superChat: { amount: "$5" } })', chat.context)
  await chat.frame()
  assert.equal(chat.context.superChatComments.length, 1)
  assert.equal(chat.context.comments.length, 0)

  chat.setRendered(true)
  chat.list.scheduleFlush(true)
  await chat.frame()
  assert.equal(chat.context.superChatComments.length, 1)
  assert.equal(chat.context.comments.length, 1)
})

test('queued following respects leaving the live edge', async () => {
  const chat = setup()
  runInContext('releaseReplayComments()', chat.context)
  chat.list.stayAtEnd = false
  await chat.frame()
  assert.equal(chat.scrolls(), 0)
})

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

test('only input toward older messages leaves the live edge', () => {
  const chat = setup(0)
  // At the live edge these scroll nothing, so no scroll event would offer Scroll to Bottom.
  chat.list.handleWheel({ deltaY: 100 })
  chat.list.handleWheel({ deltaY: 0 })
  for (const key of ['ArrowDown', 'PageDown', 'End', ' ']) chat.list.handleScrollKeydown({ key })
  assert.equal(chat.list.stayAtEnd, true)
  assert.equal(chat.list.showScrollToBottom.value, false)

  chat.list.handleScrollKeydown({ key: ' ', shiftKey: true })
  assert.equal(chat.list.stayAtEnd, false)
  // It offers the way back even if the input moves nothing.
  assert.equal(chat.list.showScrollToBottom.value, true)
  chat.list.returnToLiveEdge()
  chat.list.handleWheel({ deltaY: -100 })
  assert.equal(chat.list.stayAtEnd, false)
})
