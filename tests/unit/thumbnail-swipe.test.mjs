import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick } from 'vue'
import { loadModule } from '../helpers/load-module.mjs'
import { setUpListVideo } from '../helpers/list-video.mjs'

const frames = new Map()
let nextFrame = 1
globalThis.requestAnimationFrame = callback => { frames.set(nextFrame, callback); return nextFrame++ }
globalThis.cancelAnimationFrame = id => frames.delete(id)
/** Runs the pending animation frames and returns how many ran. */
function runFrame() {
  const pending = [...frames.values()]
  frames.clear()
  for (const callback of pending) callback()
  return pending.length
}

const { useThumbnailSwipe } = await loadModule('src/renderer/composables/useThumbnailSwipe.js', { isReducedMotionEnabled: () => true })

function gesture() {
  const calls = []
  const actions = { left: { run: () => calls.push('Left') }, right: { run: () => calls.push('Right') } }
  const resolved = []
  const swipe = useThumbnailSwipe({
    getAction: direction => {
      resolved.push(direction)
      return actions[direction]
    },
    cancelHold: () => calls.push('cancelHold'),
    suppressClick: () => calls.push('suppressClick'),
  })
  // The card and the feedback the swipe writes its position and progress to.
  const card = { style: { translate: '' } }
  const feedback = { style: { setProperty(name, value) { this[name] = value } } }
  const frame = {
    contains: () => true,
    getBoundingClientRect: () => ({ width: 240 }),
    setPointerCapture() {},
    querySelector: selector => selector.includes('thumbnailSwipeFeedback') ? feedback : card,
  }
  const event = (x, y = 0, overrides = {}) => ({
    pointerType: 'touch',
    isPrimary: true,
    pointerId: 1,
    clientX: x,
    clientY: y,
    target: { closest: () => false },
    currentTarget: frame,
    stopPropagation() {},
    ...overrides,
  })
  const run = (positions, finish = 'finishSwipe') => {
    swipe.startSwipe(event(0))
    for (const [x, y] of positions) swipe.moveSwipe(event(x, y))
    swipe[finish](event(...positions.at(-1)))
  }
  return { swipe, calls, resolved, card, feedback, event, run }
}

test('left swipe commits once on release and suppresses navigation', async () => {
  const { swipe, calls, card, feedback, event } = gesture()
  swipe.startSwipe(event(0))
  swipe.moveSwipe(event(-80))
  runFrame()
  assert.equal(swipe.swipe.value.direction, 'left')
  assert.equal(swipe.swipe.value.ready, true)
  // The position follows the render that adds the feedback.
  await nextTick()
  assert.equal(card.style.translate, '-80px 0')
  assert.equal(feedback.style['--video-swipe-progress'], '1')
  assert.ok(!calls.includes('Left'))
  swipe.finishSwipe(event(-80))
  swipe.finishSwipe(event(-80))
  assert.equal(calls.filter(call => call === 'Left').length, 1)
  assert.ok(calls.includes('cancelHold'))
  assert.ok(calls.includes('suppressClick'))
  assert.equal(swipe.swipe.value, null)
  assert.equal(card.style.translate, '', 'the card returns to its own position')
})

test('moves within a frame render once, and release uses where the finger lifted', async () => {
  const { swipe, calls, resolved, card, event } = gesture()
  swipe.startSwipe(event(0))
  for (const x of [-10, -20, -30]) swipe.moveSwipe(event(x))
  assert.equal(swipe.swipe.value, null, 'moves wait for the next frame')
  assert.equal(runFrame(), 1, 'moves within a frame share one update')
  await nextTick()
  assert.equal(card.style.translate, '-30px 0')
  // Moves that leave the direction and readiness alone move the card without
  // a new state, which would render the whole card again on every frame.
  const state = swipe.swipe.value
  swipe.moveSwipe(event(-35))
  runFrame()
  assert.equal(swipe.swipe.value, state)
  assert.equal(card.style.translate, '-35px 0', 'the card moves in the same frame')
  // The card's enabled check resolves it once too.
  assert.equal(resolved.filter(direction => direction === 'left').length, 2, 'the gesture resolves its action once')
  // Both moves stay below the 60px threshold, so only the lift can commit.
  swipe.moveSwipe(event(-40))
  swipe.finishSwipe(event(-100))
  assert.ok(calls.includes('Left'), 'the release position commits the action')
  assert.equal(runFrame(), 0, 'release leaves no stale update')
})

for (const [name, positions, finish] of [
  ['tap', [[0, 0]]], ['short swipe', [[20, 0]]],
  ['vertical scroll', [[5, 20], [100, 30]]],
  ['diagonal scroll', [[20, 20], [100, 25]]],
  ['reversal below threshold', [[100, 0], [5, 0]]],
  ['pointer cancellation', [[100, 0]], 'cancelSwipe'],
]) {
  test(`${name} does not run an action`, () => {
    const { calls, run } = gesture()
    run(positions, finish)
    assert.ok(!calls.includes('Left') && !calls.includes('Right'))
  })
}

// The card resolves gesture actions through the same menu rows as its buttons.
test('adding to a playlist becomes removal only in an editable playlist context', async () => {
  const add = { actionId: 'addToPlaylist', label: 'Add', run() {} }
  const remove = { actionId: 'removeFromPlaylist', label: 'Remove', icon: ['fas', 'trash'], run() {} }
  const resolve = async (direction, { actions = [add, remove], inUserPlaylist = true, canRemoveFromPlaylist = true } = {}) => (await setUpListVideo({
    supportsYtDlp: false,
    store: { getters: { getThumbnailLeftSwipeAction: 'addToPlaylist', getThumbnailRightSwipeAction: 'addToPlaylist' } },
    mobileThumbnailActions: { value: actions },
    videoContextMenuItems: { value: [] },
    inUserPlaylist: { value: inUserPlaylist },
  }, { canRemoveFromPlaylist })).getThumbnailSwipeAction(direction)
  assert.equal(await resolve('left'), remove)
  assert.equal(await resolve('right'), remove)
  assert.equal(await resolve('left', { canRemoveFromPlaylist: false }), add)
  assert.equal(await resolve('right', { inUserPlaylist: false }), add)
  assert.equal(await resolve('right', { actions: [add] }), null)
})

test('bookmarking becomes removal only in the bookmark playlist', async () => {
  const bookmark = { actionId: 'quickBookmark', label: 'Bookmark', run() {} }
  const remove = { actionId: 'removeFromPlaylist', label: 'Remove', run() {} }
  const bookmarks = { _id: 'bookmarks' }
  const resolve = async ({ selected = bookmarks, target = bookmarks, canRemoveFromPlaylist = true } = {}) => (await setUpListVideo({
    supportsYtDlp: false,
    store: { getters: { getThumbnailLeftSwipeAction: 'quickBookmark' } },
    mobileThumbnailActions: { value: [bookmark, remove] },
    videoContextMenuItems: { value: [] },
    inUserPlaylist: { value: true },
    selectedUserPlaylist: { value: selected },
    quickBookmarkPlaylist: { value: target },
  }, { canRemoveFromPlaylist })).getThumbnailSwipeAction('left')
  assert.equal(await resolve(), remove)
  assert.equal(await resolve({ selected: { _id: 'other' } }), bookmark)
  assert.equal(await resolve({ selected: null, target: undefined }), bookmark)
  assert.equal(await resolve({ canRemoveFromPlaylist: false }), bookmark)
})
