import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'
import { mountComponent } from '../helpers/mount-component.mjs'
import { runPlayerComposables } from '../helpers/player-composables.mjs'

const store = { getters: { getAnimationSpeed: 1, getAutoPictureInPictureTriggers: [], getPhoneMiniPlayerControls: [] } }
const page = { documentElement: { clientWidth: 800, clientHeight: 900, classList: { contains: () => false } }, querySelector: () => null }

test('mobile morph keeps player and video layout fixed between animation frames', async () => {
  const writes = []
  const style = {
    setProperty(name, value) { writes.push([name, value]) },
    removeProperty() {},
  }
  const videoStyle = { setProperty(name, value) { this[name] = value }, removeProperty(name) { delete this[name]; if (name === 'clip-path') delete this.clipPath } }
  const overlayStyle = { removeProperty() { delete this.opacity } }
  const attributes = new Set()
  const { createMobileMiniMorph } = await loadModule('src/renderer/components/FtShakaVideoPlayer/opentubex/scrollMiniPlayerMorph.js')
  const methods = createMobileMiniMorph({
    container: {
      value: {
        style,
        hasAttribute: name => attributes.has(name),
        setAttribute: name => attributes.add(name),
        removeAttribute: name => attributes.delete(name),
        querySelector: () => null,
        querySelectorAll: selector => selector === '.musicAudioMetadata' ? [] : [{ style: videoStyle, classList: { contains: () => false } }],
      }
    },
    video: { value: { style: videoStyle } },
    mobileMiniBarOverlay: { value: { style: overlayStyle } },
  })
  const render = methods.renderMobileMiniMorph
  const from = { left: 8, top: 80, width: 400, height: 225 }
  const to = { left: 0, top: 700, width: 400, height: 76 }
  const videoFrom = { left: 0, top: 0, width: 400, height: 225 }
  const videoTo = { left: 8, top: 6, width: 112, height: 63 }
  // Like DOMRect, these coordinates are inherited rather than own fields.
  const domRect = Object.create(from)
  render(domRect, to, videoFrom, videoTo, 0, false)
  assert.ok(writes.some(([name, value]) => name === '--mobile-mini-left' && value === '8px'))
  assert.ok(writes.some(([name, value]) => name === '--mobile-mini-height' && value === '225px'))
  assert.ok(writes.every(([, value]) => !/undefined|NaN/.test(value)))
  writes.length = 0
  render(from, to, videoFrom, videoTo, 0.5, false)
  assert.deepEqual(writes.map(([name]) => name).sort(), [
    'transform'
  ])
  assert.equal(videoStyle.clipPath, 'none', 'matching aspect ratios do not need a clipping layer')
  assert.ok(Math.abs(Number(overlayStyle.opacity) - 0.75) < 0.001)
  methods.clearMobileMiniMorph()
  assert.equal(videoStyle.clipPath, undefined)
  assert.equal(overlayStyle.opacity, undefined)
  writes.length = 0
  render(to, { ...from, height: 300 }, videoTo, { ...videoFrom, height: 300 }, 0.5, true)
  assert.ok(writes.some(([name, value]) => name === '--mobile-mini-video-base-width' && value === '400px'))
  assert.ok(writes.some(([name, value]) => name === '--mobile-mini-video-base-height' && value === '300px'),
    'restoration uses the 4:3 inline surface instead of the 16:9 thumbnail')
  writes.length = 0
  render(to, { ...from, width: 500, height: 375 }, videoTo, { ...videoFrom, width: 500, height: 375 }, 1, true)
  assert.deepEqual(writes.map(([name]) => name), ['transform'], 'resizing keeps the decode surface fixed')
  assert.match(writes[0][1], /scale\(1\.25\)/)
  assert.equal(videoStyle.clipPath, 'none')
  methods.clearMobileMiniMorph()
})

async function fixture({ reducedMotion = false, available = true, phonePanel = false, restoring = false, finishRejects = false, activationSucceeds = true, format = 'dash', mobile = false } = {}) {
  let reads = 0
  let navigations = 0
  let previewProgress = 0
  let activated = false
  let deactivated = false
  let haptics = 0
  let updates = 0
  const stash = { value: 'left' }
  const scrollMiniPlayerActive = { value: restoring }
  const frames = new Map()
  const animations = []
  const style = { removeProperty(key) { delete this[key.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] } }
  const from = restoring
    ? { x: 172.25, y: 570.75, width: 210.5, height: 118.40625 }
    : { x: 10.25, y: 80.5, width: 390.5, height: 219.65625 }
  const to = { left: 172.25, top: 570.75, width: 210.5, height: 118.40625 }
  const container = {
    value: {
      style,
      offsetHeight: 219.65625,
      hasAttribute: name => phonePanel && name === 'data-phone-panel-video',
      setAttribute() {},
      removeAttribute() {},
      querySelectorAll: () => [],
      getBoundingClientRect() { reads++; return from },
    }
  }
  let destination = null
  const methods = await runPlayerComposables(['useScrollMiniPlayer'], {
    document: page,
    onMounted() {},
    inject: () => ({
      detached: { value: true },
      tabPresented: { value: true },
      minimize() {},
      beginMinimizePreview() { navigations++ },
      beginRestorePreview() { return true },
      updateMinimizePreview(progress) { previewProgress = progress },
      async finishMinimizePreview(commit) {
        if (finishRejects) throw new Error('handoff failed')
        if (!commit) navigations--
        if (restoring && commit) this.detached.value = false
      },
      clearMinimizePreview() {},
    }),
    container,
    video: { value: { getBoundingClientRect: () => from, style: { removeProperty() {} } } },
    usesMobileMiniBar: () => mobile,
    performance: { now: () => 0 },
    holdPageGesture: () => () => {},
    getAnimationSpeedMultiplier: () => 1,
    store,
    nextTick: async callback => callback(),
    scrollMiniPlaceholder: { value: { getBoundingClientRect: () => ({ left: 0, top: 80, width: 390, height: 219.375 }) } },
    scrollMiniPlaceholderHeight: { value: 0 },
    scrollMiniPlayerDragStyle: { value: null },
    mobileMiniBarOverlayStyle: { value: null },
    mobileMiniBarOverlay: { value: null },
    scrollMiniPlayerActive,
    scrollMiniVideoAspectRatio: { value: 16 / 9 },
    playerSuspended: { value: !available },
    props: { format },
    fullWindowEnabled: { value: false },
    isFullscreenOrFullWindow: () => false,
    cancelScrollMiniPlayerLayoutAnimation() {},
    updateScrollMiniVideoAspectRatio() {},
    clampScrollMiniPlayerRect: rect => rect,
    scrollMiniPlayerStashedSide: stash,
    applyScrollMiniPlayerRect(rect) { destination = rect },
    getSavedScrollMiniPlayerRect: () => to,
    reanchorScrollMiniPlayerRect: rect => rect,
    requestAnimationFrame(callback) { frames.set(1, callback); return 1 },
    cancelAnimationFrame(id) { frames.delete(id) },
    activateScrollMiniPlayer() { activated = true; scrollMiniPlayerActive.value = activationSucceeds },
    deactivateScrollMiniPlayer() { deactivated = true; scrollMiniPlayerActive.value = false },
    lightHaptic() { haptics++ },
    updateScrollMiniPlayer() { updates++ },
    isReducedMotionEnabled: () => reducedMotion,
    scrollMiniPlayerAnimating: { value: false },
    animateScrollMiniPlayerLayout: (...args) => { animations.push(args) },
  })
  return { methods, style, frames, animations, stash, progress: () => previewProgress, destination: () => destination, reads: () => reads, navigations: () => navigations, activated: () => activated, deactivated: () => deactivated, haptics: () => haptics, updates: () => updates }
}

test('drag batches pointer samples into one transform without reading layout per move', async () => {
  const f = await fixture()
  assert.equal(f.methods.beginScrollMiniPlayerDrag(), true)
  for (let y = 1; y <= 100; y++) f.methods.moveScrollMiniPlayerDrag(12.5, y)
  assert.equal(f.frames.size, 1)
  assert.equal(f.reads(), 1)
  f.frames.get(1)()
  assert.match(f.style.transform, /^translate\([\d.]+px, [\d.]+px\) scale\(0\.\d+, 0\.\d+\)$/)
  assert.equal(f.reads(), 1)
  assert.equal(f.progress(), 1)
})

test('Android back progress follows the full dock path with fractional player geometry', async () => {
  const f = await fixture()
  f.methods.beginScrollMiniPlayerDrag()
  f.methods.updateScrollMiniPlayerBackProgress(0.5)
  f.frames.get(1)()
  const halfway = Number(f.style.transform.match(/translate\([^,]+, ([\d.]+)px/)[1])
  assert.equal(halfway, (570.75 - 80.5) / 2)
  f.methods.updateScrollMiniPlayerBackProgress(1)
  f.frames.get(1)()
  assert.equal(Number(f.style.transform.match(/translate\([^,]+, ([\d.]+)px/)[1]), 570.75 - 80.5)
  assert.equal(f.reads(), 1)
})

test('cancellation removes pending frames and restores the original player without navigation', async () => {
  const f = await fixture()
  f.methods.beginScrollMiniPlayerDrag()
  f.methods.moveScrollMiniPlayerDrag(0, 30)
  const finished = f.methods.finishScrollMiniPlayerDrag(false)
  await Promise.resolve()
  const runFrame = time => {
    const frame = f.frames.get(1)
    f.frames.delete(1)
    frame(time)
  }
  runFrame(300)
  await Promise.resolve()
  // The last step is drawn before the blocking navigation work starts.
  assert.equal(f.style.transform, 'translate(0px, 0px) scale(1, 1)')
  runFrame(316)
  await finished
  assert.equal(f.frames.size, 0)
  assert.equal(f.style.transform, undefined)
  assert.equal(f.style.willChange, undefined)
  assert.equal(f.navigations(), 0)
  assert.equal(f.animations.length, 0)
  assert.equal(f.haptics(), 0)
})

test('committing minimizes once and reduced motion skips the release animation', async () => {
  const f = await fixture({ reducedMotion: true })
  f.methods.beginScrollMiniPlayerDrag()
  f.methods.moveScrollMiniPlayerDrag(0, 200)
  await f.methods.finishScrollMiniPlayerDrag(true)
  await f.methods.finishScrollMiniPlayerDrag(true)
  assert.equal(f.navigations(), 1)
  assert.equal(f.activated(), true)
  assert.equal(f.haptics(), 1)
  assert.equal(f.stash.value, null)
  assert.equal(f.destination().left, 172.25)
  assert.equal(f.animations.length, 0)
  assert.equal(f.style.transform, undefined)
})

test('failed preview handoff still clears inline drag state', async () => {
  const f = await fixture({ reducedMotion: true, finishRejects: true })
  f.methods.beginScrollMiniPlayerDrag()
  f.methods.moveScrollMiniPlayerDrag(0, 200)
  await assert.rejects(f.methods.finishScrollMiniPlayerDrag(true), /handoff failed/)
  assert.equal(f.style.transform, undefined)
  assert.equal(f.style.willChange, undefined)
  assert.equal(f.methods.beginScrollMiniPlayerDrag(), true)
})

test('failed Watch restore keeps the retained mini player active', async () => {
  const f = await fixture({ restoring: true, reducedMotion: true, finishRejects: true })
  f.methods.beginScrollMiniPlayerDrag(true)
  await assert.rejects(f.methods.finishScrollMiniPlayerDrag(true), /handoff failed/)
  assert.equal(f.deactivated(), false)
  assert.equal(f.activated(), false)
  assert.equal(f.stash.value, 'left')
  assert.equal(f.updates(), 1)
})

test('unavailable playback does not capture a drag', async () => {
  const f = await fixture({ available: false })
  assert.equal(f.methods.beginScrollMiniPlayerDrag(), false)
  assert.equal(f.reads(), 0)
})

test('an open phone panel allows explicit minimization while blocking automatic docking', async () => {
  const f = await fixture({ phonePanel: true, reducedMotion: true })
  assert.equal(f.methods.canUseScrollMiniPlayerBase(), false, 'the panel keeps its inline player while scrolling')
  assert.equal(f.methods.beginScrollMiniPlayerDrag(), true, 'swiping the video must still begin minimization')
  await f.methods.finishScrollMiniPlayerDrag(true)
  assert.equal(f.activated(), true)
  assert.equal(f.haptics(), 1)
})

test('navigation can hide the watch view without losing the drag handoff dimensions', async () => {
  const player = await runPlayerComposables(['useScrollMiniPlayer'], {
    document: page,
    store,
    onMounted() {},
    inject() {},
    props: {},
    container: { value: { offsetWidth: 0, offsetHeight: 0 } },
    inlineDrag: { from: { width: 412.19049, height: 231.857147 } },
  })
  const height = player.getScrollMiniPlaceholderLayoutHeight()
  assert.ok(height > 231 && height < 233)
})

for (const commit of [true, false]) {
  test(`upward drag expands toward Watch and ${commit ? 'restores' : 'keeps'} the mini player`, async () => {
    const f = await fixture({ restoring: true, reducedMotion: true })
    assert.equal(f.methods.beginScrollMiniPlayerDrag(true), true)
    f.methods.moveScrollMiniPlayerDrag(0, -24)
    f.frames.get(1)()
    assert.equal(f.progress(), 1 - 24 / 490.75)
    await f.methods.finishScrollMiniPlayerDrag(commit)
    assert.equal(f.deactivated(), commit)
    assert.equal(f.haptics(), Number(commit))
    assert.equal(f.style.transform, undefined)
    assert.equal(f.updates(), Number(!commit))
  })
}

test('Watch return resets browsing scroll before revealing the Watch route', async () => {
  const window = {
    scrollY: 420,
    scrollTo() { this.scrollY = 0 }
  }
  let scrollAtNavigation = null
  const browsingEntry = { scroll: { left: 0, top: 420 } }
  const tab = { historyIndex: 0, history: [browsingEntry] }
  const isWatchRoute = { value: false }
  const { bindings } = await mountComponent('src/renderer/components/TabContent/TabWatchContent.vue', {
    props: { tabId: 'watch', route: {} },
    stand: {
      previewRestoring: { value: true },
      previewScroll: { left: 0, top: 420 },
      returnToVideo: async () => {
        scrollAtNavigation = window.scrollY
        browsingEntry.scroll = { left: 0, top: window.scrollY }
        tab.history.push({ scroll: { left: 0, top: 0 } })
        tab.historyIndex = 1
        isWatchRoute.value = true
      },
      isWatchRoute,
      store: {
        getters: { getTabById: () => tab },
        commit: (_mutation, { historyIndex, scroll }) => { tab.history[historyIndex].scroll = scroll }
      },
      window
    },
    load: { shallow: true },
  })
  await bindings.finishMinimizePreview(true)
  assert.equal(scrollAtNavigation, 0)
  assert.equal(browsingEntry.scroll.top, 420)
})

for (const navigatedAway of [false, true]) {
  test(`close ${navigatedAway ? 'disposes a retained page' : 'only hides a player from another tab'}`, async () => {
    let disposals = 0
    const player = await runPlayerComposables(['useScrollMiniPlayer'], {
      document: page,
      onMounted() {},
      props: {},
      store,
      scrollMiniPlayerDetached: { value: true },
      inject: () => ({
        detached: { value: navigatedAway },
        tabPresented: { value: true },
        dismiss: () => {
          assert.equal(player.scrollMiniPlayerDismissed.value, true, 'Hide the player before asynchronous disposal can paint it again')
          disposals++
        }
      }),
    })
    player.dismissCrossTabMiniPlayer()
    assert.equal(disposals, navigatedAway ? 1 : 0)
    assert.equal(player.scrollMiniPlayerDismissed.value, true)
  })
}

test('mobile audio mini-player eligibility covers explicit minimization', async () => {
  const f = await fixture({ format: 'audio', mobile: true })
  assert.equal(f.methods.canUseScrollMiniPlayerBase(true), true)
})

test('mobile audio observes inline visibility for scroll docking', async () => {
  let observed = false
  const player = await runPlayerComposables(['useScrollMiniPlayer'], {
    document: page,
    store,
    onMounted() {},
    inject() {},
    props: { format: 'audio' },
    usesMobileMiniBar: () => true,
    scrollMiniAnchor: { value: {} },
    updateScrollMiniPlayer() {},
    IntersectionObserver: class { observe() { observed = true } },
  })
  player.setupScrollMiniIntersectionObserver()
  assert.equal(observed, true)
})
