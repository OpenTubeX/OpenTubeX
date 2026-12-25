import assert from 'node:assert/strict'
import test from 'node:test'
import { createAndroidBackGestureHandler, getAndroidBackPlayer, registerAndroidBackPlayer } from '../../src/renderer/helpers/androidBackGesture.js'
import { loadModule } from '../helpers/load-module.mjs'

const useAndroidBack = async (options, stand) => (await loadModule('src/renderer/composables/useAndroidBack.js', stand)).useAndroidBack(options)

function drawerDocument(drawer, activeElement = { closest: () => null }) {
  return { activeElement, querySelector: selector => selector === '.sideNav' ? drawer : null }
}

function drawerElement(animation) {
  return {
    isConnected: true,
    inert: false,
    querySelector: () => null,
    animate: () => animation,
    getBoundingClientRect: () => ({ width: 240 }),
    style: { getPropertyValue: () => '', getPropertyPriority: () => '', setProperty() {}, removeProperty() {} },
  }
}

function fixture(available = true) {
  const calls = []
  const preview = {
    begin: () => { calls.push('begin'); return available },
    update: progress => calls.push(progress),
    finish: async commit => { calls.push(commit ? 'dock' : 'restore') },
    cancel: () => calls.push('cancel'),
  }
  const handler = createAndroidBackGestureHandler({ getPreview: () => preview, back: async () => { calls.push('back') } })
  return { handler, calls, preview }
}

test('predictive cancellation restores the preview without navigating', async () => {
  const { handler, calls } = fixture()
  await handler.handle({ phase: 'start' })
  await handler.handle({ phase: 'progress', progress: 0.35 })
  await handler.handle({ phase: 'progress', progress: 0.1 })
  await handler.handle({ phase: 'cancel' })
  assert.deepEqual(calls, ['begin', 0.35, 0.1, 'restore'])
})

test('later Back presses wait for the current gesture to settle instead of disappearing', async () => {
  const { handler, calls, preview } = fixture()
  const settling = Promise.withResolvers()
  preview.finish = async () => { calls.push('dock'); await settling.promise }
  await handler.handle({ phase: 'start' })
  await handler.handle({ phase: 'progress', progress: 1.2 })
  const commit = handler.handle({ phase: 'commit' })
  const secondCommit = handler.handle({ phase: 'commit' })
  await handler.handle({ phase: 'progress', progress: 0.5 })
  settling.resolve()
  await commit
  await secondCommit
  assert.deepEqual(calls, ['begin', 1, 'dock', 'back'])
})

test('ordinary back handles buttons and unavailable predictive destinations', async () => {
  const { handler, calls } = fixture(false)
  await handler.handle({ phase: 'commit' })
  await handler.handle({ phase: 'start' })
  await handler.handle({ phase: 'cancel' })
  await handler.handle({ phase: 'start' })
  await handler.handle({ phase: 'commit' })
  assert.deepEqual(calls, ['back', 'begin', 'begin', 'back'])
})

test('Back pressed while cancellation restores a preview runs after restoration', async () => {
  const { handler, calls, preview } = fixture()
  const settling = Promise.withResolvers()
  preview.finish = async () => { calls.push('restore'); await settling.promise }
  await handler.handle({ phase: 'start' })
  const cancel = handler.handle({ phase: 'cancel' })
  await handler.handle({ phase: 'commit' })
  await handler.handle({ phase: 'commit' })
  assert.deepEqual(calls, ['begin', 'restore'])
  settling.resolve()
  await cancel
  assert.deepEqual(calls, ['begin', 'restore', 'back', 'back'])
})

test('teardown discards Back presses queued behind a settling preview', async () => {
  const { handler, calls, preview } = fixture()
  const settling = Promise.withResolvers()
  preview.finish = async () => { calls.push('dock'); await settling.promise }
  await handler.handle({ phase: 'start' })
  const commit = handler.handle({ phase: 'commit' })
  await handler.handle({ phase: 'commit' })
  handler.dispose()
  settling.resolve()
  await commit
  assert.deepEqual(calls, ['begin', 'dock', 'cancel'])
})

test('teardown cancels a held gesture and ignores late native events', async () => {
  const { handler, calls } = fixture()
  await handler.handle({ phase: 'start' })
  handler.dispose()
  await handler.handle({ phase: 'commit' })
  assert.deepEqual(calls, ['begin', 'cancel'])
})

test('a failed handoff does not leave subsequent gestures locked', async () => {
  const { handler, preview } = fixture()
  preview.finish = async () => { throw new Error('navigation failed') }
  await handler.handle({ phase: 'start' })
  await assert.rejects(handler.handle({ phase: 'commit' }), /navigation failed/)
  await handler.handle({ phase: 'commit' })
})

test('retained players are selected by tab and an old unmount cannot remove a replacement', () => {
  const first = fixture().preview
  const second = fixture().preview
  const removeFirst = registerAndroidBackPlayer('one', first)
  const removeSecond = registerAndroidBackPlayer('one', second)
  const removeOther = registerAndroidBackPlayer('two', first)
  removeFirst()
  assert.equal(getAndroidBackPlayer('one'), second)
  assert.equal(getAndroidBackPlayer('two'), first)
  removeSecond()
  removeOther()
  assert.equal(getAndroidBackPlayer('one'), null)
})

test('root allows the system preview only when no confirmation, history, fullscreen or layer consumes Back', async () => {
  const getters = { getConfirmCloseApp: false, getTabHistoryState: () => ({ canGoBack: false }) }
  let wide = true
  const document = { fullscreenElement: null, querySelector: () => null }
  let layerVisible = false
  const refs = Object.fromEntries(['isSideNavOpen', 'settingsWindowOpen', 'isAnyPromptOpen', 'mobileContextMenuOpen']
    .map(name => [name, { value: null }]))
  const { shouldInterceptAndroidBack: shouldIntercept } = await useAndroidBack({
    store: { getters },
    presentedTabId: { value: 'one' },
    hasVisibleGamepadLayer: () => layerVisible,
    ...refs
  }, { document, window: { matchMedia: () => ({ matches: wide }) } })
  assert.equal(shouldIntercept(), false)
  getters.getConfirmCloseApp = true
  assert.equal(shouldIntercept(), true)
  getters.getConfirmCloseApp = false
  getters.getTabHistoryState = () => ({ canGoBack: true })
  assert.equal(shouldIntercept(), true)
  getters.getTabHistoryState = () => ({ canGoBack: false })
  for (const ref of Object.values(refs)) {
    ref.value = true
    assert.equal(shouldIntercept(), true)
    ref.value = null
  }
  document.fullscreenElement = {}
  assert.equal(shouldIntercept(), true)
  document.fullscreenElement = null
  layerVisible = true
  assert.equal(shouldIntercept(), true)
  layerVisible = false
  // Icon dropdowns have no popup role, so they need their own check.
  document.querySelector = selector => selector.split(', ').includes('.iconDropdown') ? {} : null
  assert.equal(shouldIntercept(), true)
  document.querySelector = () => null
  // Narrow layouts replace the drawer with the bottom bar, so it cannot consume Back.
  wide = false
  refs.isSideNavOpen.value = true
  assert.equal(shouldIntercept(), false)
})

test('Back previews a prompt or dropdown above the side nav instead of the side nav', async () => {
  let animated = false
  const drawer = { ...drawerElement({}), animate: () => { animated = true } }
  const getPreview = async (document, isAnyPromptOpen) => (await useAndroidBack({
    isSideNavOpen: { value: true },
    useWatchSideNavOverlay: { value: false },
    isLocaleRightToLeft: { value: false },
    isAnyPromptOpen: { value: isAnyPromptOpen },
    settingsWindowOpen: { value: false },
    mobileContextMenuOpen: { value: false },
    presentedTabId: { value: null },
  }, {
    document,
    window: { matchMedia: () => ({ matches: true }) },
    handleAndroidBack: async () => {},
    getAndroidBackTarget: () => ({ closest: () => null, classList: { contains: () => false } }),
    getAndroidBackView: () => null,
    getComputedStyle: () => ({ inlineSize: '200px' }),
    isReducedMotionEnabled: () => false,
    applyAnimationSpeed: animation => animation,
  })).getAndroidBackPreview()
  const prompt = await getPreview(drawerDocument(drawer), true)
  assert.ok(!prompt?.begin(), 'an inert side nav behind a prompt is not the Back target')
  const dropdown = { closest: selector => selector.includes('.iconDropdown') ? {} : null }
  const preview = await getPreview(drawerDocument(drawer, dropdown), false)
  preview?.begin()
  assert.equal(animated, false)
})
