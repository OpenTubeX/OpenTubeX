import assert from 'node:assert/strict'
import { test } from 'node:test'

import { keepControlsShown } from '../../src/renderer/helpers/player/keepControlsShown.js'
import { loadModule } from '../helpers/load-module.mjs'

async function fixture() {
  let factory
  const store = { getters: { getShowSeekBarFilmstrip: true } }
  const window = {}
  class SeekBar {
    constructor(parent, controls) {
      this.video = controls.video
      this.controls = controls
      this.player = {}
      // Window listeners share event types with the bar's own, so keep them apart.
      const key = (target, type) => target === window ? `window:${type}` : type
      this.eventManager = {
        listen: (target, type, listener) => controls.listeners.set(key(target, type), listener),
        unlisten: (target, type) => controls.listeners.delete(key(target, type))
      }
      const properties = new Map()
      const classes = new Set()
      this.container = {
        classList: {
          toggle: (name, force) => force ? classes.add(name) : classes.delete(name),
          remove: (...names) => names.forEach(name => classes.delete(name)),
          contains: name => classes.has(name),
        },
        style: { background: '', setProperty: (name, value) => properties.set(name, value), getPropertyValue: name => properties.get(name) },
        querySelector: () => controls.timePreview,
        matches: selector => selector === ':hover' && controls.barHovered,
        dispatchEvent() {},
      }
      this.bar = {
        min: '0',
        max: '30',
        events: [],
        getBoundingClientRect: () => ({ left: 100, width: 312 }),
        dispatchEvent(event) { this.events.push(event) },
      }
      this.setValue(this.video.currentTime)
      this.update()
    }

    get value() { return this.getValue() }
    getValue() { return Number(this.bar.value) }
    setValue(time) { this.bar.value = time }
    update() {
      this.paintedTime = this.value
      this.container.style.background = `linear-gradient(to right, red 0%, red 0%, red ${this.value / 30 * 100}%, white ${this.value / 30 * 100}%, white 90%, black 90%)`
    }

    onChangeStart(fromTouchEvent = false) { this.changeStartedFromTouch = fromTouchEvent }
    onChange() {}
    onChangeEnd() { this.changeEnds = (this.changeEnds ?? 0) + 1 }
    release() { this.released = true }
  }
  class SeekFilmstrip {
    constructor() {
      this.time = null
      const properties = new Map()
      this.hint = { style: { setProperty: (name, value) => properties.set(name, value), getPropertyValue: name => properties.get(name) }, animate() {} }
      this.hintLabel = { dataset: {}, animate() {} }
    }

    show(time) {
      this.time = time
      return Promise.resolve()
    }

    hide() { this.time = null }
  }
  await loadModule('src/renderer/components/FtShakaVideoPlayer/player-components/SeekPreviewBar.js', {
    keepControlsShown,
    SeekFilmstrip,
    store,
    isReducedMotionEnabled: () => false,
    applyAnimationSpeed: animation => animation,
    i18n: { global: { t: key => key } },
    window,
    document: {},
    THUMB_SIZE: 12,
    PointerEvent: class { constructor(type) { this.type = type } },
    shaka: {
      ui: { SeekBar, Controls: { registerSeekBar: value => { factory = value } } },
      util: { FakeEvent: class { constructor(type, init) { Object.assign(this, { type }, init) } } },
    },
  })
  const playerAttributes = new Set()
  const player = {
    matches: selector => selector === ':hover' && controls.hovered,
    hasAttribute: name => playerAttributes.has(name),
    setAttribute: name => playerAttributes.add(name),
    removeAttribute: name => playerAttributes.delete(name),
  }
  const controls = {
    video: { currentTime: 15, paused: false },
    listeners: new Map(),
    seeking: false,
    shown: 0,
    events: [],
    timePreview: { style: { visibility: 'visible' } },
    config: { showUIAlways: false },
    hovered: true,
    barHovered: true,
    hidden: 0,
    setSeeking(value) { this.seeking = value },
    showUI() { this.shown++; this.seekingWhenShown = this.seeking },
    hideUI() { this.hidden++ },
    getConfig() { return this.config },
    getVideoContainer: () => player,
    barAttached: true,
    getControlsContainer() { return { contains: element => element === bar.bar && controls.barAttached } },
    dispatchEvent(event) { this.events.push(event) },
  }
  const bar = factory.create({}, controls)
  const preview = (time, showPreview = false) => controls.listeners.get('seekpreviewchange')({ time, showPreview })
  const drag = time => {
    bar.setValue(time)
    bar.onChange()
  }
  return { bar, controls, preview, drag, store }
}

test('ordinary seek bar updates keep following playback', async () => {
  const { bar, controls } = await fixture()
  assert.equal(bar.value, 15, 'Initial update works before the subclass constructor finishes')
  assert.equal(bar.container.style.getPropertyValue('--sponsorblock-played'), '50')
  controls.video.currentTime = 16
  bar.setValue(16)
  assert.equal(bar.value, 16)
  assert.equal(controls.seeking, false)
  assert.equal(controls.shown, 0)
})

test('preview thumb and played track follow the gesture instead of progress updates', async () => {
  const { bar, controls, preview } = await fixture()
  preview(21)
  assert.equal(bar.value, 21)
  assert.equal(bar.paintedTime, 21)
  assert.equal(bar.container.style.getPropertyValue('--sponsorblock-played'), '70')
  assert.equal(controls.seeking, true)
  assert.equal(controls.shown, 1)
  assert.equal(controls.seekingWhenShown, false, 'Shaka keeps paused controls up only while not seeking')
  assert.equal(controls.video.currentTime, 15)
  assert.equal(controls.video.paused, false)
  bar.setValue(15.5)
  bar.update()
  assert.equal(bar.value, 21)
  assert.equal(bar.paintedTime, 21)
  preview(9)
  assert.equal(bar.value, 9)
  assert.equal(bar.paintedTime, 9)
  assert.equal(controls.shown, 1, 'Only beginning a gesture reveals the controls')
})

for (const paused of [false, true]) {
  test(`cancelling restores the current playback position while paused=${paused}`, async () => {
    const { bar, controls, preview } = await fixture()
    controls.video.paused = paused
    preview(21)
    controls.video.currentTime = 16
    preview(null)
    assert.equal(bar.value, 16)
    assert.equal(bar.paintedTime, 16)
    assert.equal(Number(bar.container.style.getPropertyValue('--sponsorblock-played')), 16 / 30 * 100)
    assert.equal(controls.seeking, false)
    assert.equal(controls.video.paused, paused)
    bar.setValue(16.5)
    assert.equal(bar.value, 16.5)
  })
}

test('releasing a committed seek keeps its new position', async () => {
  const { bar, controls, preview } = await fixture()
  preview(21)
  controls.video.currentTime = 21
  preview(null)
  assert.equal(bar.value, 21)
  assert.equal(bar.paintedTime, 21)
  assert.equal(controls.seeking, false)
})

test('with the filmstrip turned off, drags and swipes keep the single thumbnail', async () => {
  const { bar, controls, preview, drag, store } = await fixture()
  store.getters.getShowSeekBarFilmstrip = false
  bar.filmstrip.element = { getBoundingClientRect: () => ({ top: 0, height: 50, bottom: 50 }) }
  bar.onChangeStart()
  controls.listeners.get('window:pointermove')({ clientX: 304, clientY: 0 })
  drag(20)
  assert.equal(bar.filmstrip.time, null)
  drag(25)
  assert.equal(bar.value, 25, 'Pulling up does not start precise seeking')
  bar.onChangeEnd()

  controls.timePreview.style.visibility = 'visible'
  preview(20, true)
  assert.equal(bar.bar.events.at(-1).type, 'pointermove', 'Swipes still show the seek bar time and thumbnail')
  assert.equal(bar.filmstrip.time, null)
  assert.equal(controls.getVideoContainer().hasAttribute('data-seek-previewing'), true, 'Swipes show the popularity graph')
  preview(null, true)
  assert.equal(controls.getVideoContainer().hasAttribute('data-seek-previewing'), false)
  assert.equal(controls.timePreview.style.visibility, 'hidden', 'The thumbnail hides when the swipe ends')
})

test('a mouse drag from anywhere on the track shows the filmstrip and keeps the controls up', async () => {
  const { bar, controls, drag } = await fixture()
  const press = () => {
    controls.listeners.get('pointerdown')({ pointerType: 'mouse' })
    bar.onChangeStart()
  }
  // Shaka has already moved the thumb to the pressed spot, so only the drag counts.
  bar.setValue(20)
  press()
  drag(20.1)
  assert.equal(bar.filmstrip.time, null, 'Pressing elsewhere on the track is still a tap')
  drag(22)
  assert.equal(bar.filmstrip.time, 22)
  assert.equal(controls.config.showUIAlways, true, 'Leaving the player or resting must not hide the controls')
  bar.onChangeEnd()
  assert.equal(controls.config.showUIAlways, false)
  assert.deepEqual([controls.shown, controls.hidden], [1, 0], 'Releasing over the player restarts its hide delay')

  controls.hovered = false
  press()
  drag(25)
  bar.onChangeEnd()
  assert.deepEqual([controls.shown, controls.hidden], [1, 1], 'Releasing outside hides them like leaving the player')

  // Shaka rebuilds its controls without ending the drag, after emptying them.
  press()
  drag(28)
  const ended = bar.changeEnds
  controls.barAttached = false
  bar.release()
  assert.equal(bar.released, true)
  assert.equal(bar.changeEnds, ended + 1, 'The drag ends as a release would, so the controls stop seeking')
  assert.equal(controls.config.showUIAlways, false, 'The rebuilt controls must not stay forced up')
  assert.deepEqual([controls.shown, controls.hidden], [1, 2])

  // Destroying the controls releases the bar inside them, after stopping their timers.
  controls.barAttached = true
  press()
  drag(29)
  bar.release()
  assert.equal(controls.getVideoContainer().hasAttribute('data-seek-previewing'), false, 'The mark does not outlive the bar')
  assert.equal(bar.changeEnds, ended + 1, 'Ending the drag would use the stopped timers')
  assert.equal(controls.config.showUIAlways, false)
  assert.deepEqual([controls.shown, controls.hidden], [1, 2])

  // Touch input has no mouse press, and Shaka keeps showing the controls for it.
  bar.setValue(15)
  bar.onChangeStart()
  drag(20)
  assert.equal(bar.filmstrip.time, 20)
  assert.equal(controls.config.showUIAlways, false)
  bar.onChangeEnd()
  assert.deepEqual([controls.shown, controls.hidden], [1, 2])

  // Picture-in-Picture also keeps the controls up and can start or end during a drag.
  press()
  keepControlsShown(controls, 'pictureInPicture', true)
  bar.onChangeEnd()
  assert.equal(controls.config.showUIAlways, true, 'Ending the drag must not hide the Picture-in-Picture controls')
  press()
  keepControlsShown(controls, 'pictureInPicture', false)
  assert.equal(controls.config.showUIAlways, true, 'Ending Picture-in-Picture must not hide the dragged controls')
  bar.onChangeEnd()
  assert.equal(controls.config.showUIAlways, false, 'Both ended, so the controls fade again')
})

test('pulling up starts precise seeking from the last dragged time, not a pending strip render', async () => {
  const { bar, controls, drag } = await fixture()
  // The strip renders asynchronously, here always one move behind.
  let rendering = null
  Object.assign(bar.filmstrip, {
    pixelsPerSecond: 50,
    element: { getBoundingClientRect: () => ({ top: 0, height: 50, bottom: 50 }) },
    show(time) {
      this.time = rendering
      rendering = time
      return Promise.resolve()
    },
  })
  const move = (clientX, clientY) => controls.listeners.get('window:pointermove')({ clientX, clientY })
  bar.onChangeStart()
  move(204, 100)
  drag(10)
  move(304, 100)
  drag(20)
  // The lower half of the strip still follows the pointer's spot on the bar.
  move(304, 30)
  drag(20)
  move(314, 30)
  drag(20.5)
  assert.equal(bar.value, 20.5)
  move(304, 30)
  drag(20)
  // Pulling up past its middle keeps the time even though Shaka maps the pointer again.
  move(304, 0)
  drag(20)
  assert.equal(bar.value, 20)
  // Sideways movement now follows the strip's 50 pixels per second.
  move(354, 0)
  drag(25)
  assert.equal(bar.value, 21)
})

test('dragging back below the strip returns to seeking at the bar scale', async () => {
  const { bar, controls, drag } = await fixture()
  Object.assign(bar.filmstrip, {
    pixelsPerSecond: 50,
    element: { getBoundingClientRect: () => ({ top: 0, height: 50, bottom: 50 }) },
  })
  const move = (clientX, clientY) => controls.listeners.get('window:pointermove')({ clientX, clientY })
  bar.onChangeStart()
  move(304, 100)
  drag(20)
  move(304, 0)
  drag(20)
  move(354, 0)
  drag(25)
  assert.equal(bar.value, 21)
  // Back in the lower half it stays precise, and the hint drains toward the strip's bottom.
  move(354, 40)
  drag(25)
  assert.equal(bar.value, 21)
  await Promise.resolve()
  assert.equal(bar.filmstrip.hint.style.getPropertyValue('--ft-seek-precise-progress'), '0.4')
  // Resizing can leave the strip no finer than the bar; the drag stays precise and says so.
  bar.filmstrip.pixelsPerSecond = 1
  drag(25)
  assert.equal(bar.value, 21)
  await Promise.resolve()
  assert.equal(bar.container.classList.contains('ft-seek-filmstrip-precise'), true)
  assert.equal(bar.filmstrip.hintLabel.textContent, 'Video.Player.Precise seeking, drag down to exit')
  bar.filmstrip.pixelsPerSecond = 50
  // A pending storyboard lookup must not delay the hint when precise seeking ends.
  let finishStoryboardLookup
  bar.filmstrip.show = () => new Promise(resolve => { finishStoryboardLookup = resolve })
  // Below the strip, Shaka's value from the pointer's x applies again.
  move(354, 50)
  drag(25)
  assert.equal(bar.value, 25)
  assert.equal(bar.container.classList.contains('ft-seek-filmstrip-precise'), false)
  assert.equal(bar.filmstrip.hintLabel.textContent, 'Video.Player.Pull up for precise seeking')
  finishStoryboardLookup()
  bar.filmstrip.show = () => Promise.resolve()
  move(364, 50)
  drag(26)
  assert.equal(bar.value, 26)
  // Pulling up again resumes from there.
  move(364, 0)
  drag(26)
  move(314, 0)
  drag(21)
  assert.equal(bar.value, 25)
  bar.onChangeEnd()
  assert.equal(bar.value, 25)
})
