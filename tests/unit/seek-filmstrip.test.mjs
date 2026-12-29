import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SeekFilmstrip } from '../../src/renderer/components/FtShakaVideoPlayer/player-components/SeekFilmstrip.js'

class FakeElement {
  constructor() {
    this.children = []
    this.parent = null
    this.className = ''
    this.attributes = {}
    const properties = new Map()
    this.style = { setProperty: (name, value) => properties.set(name, value), getPropertyValue: name => properties.get(name) }
    const classes = new Set()
    this.classList = { add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) }
  }

  get firstElementChild() { return this.children[0] }
  setAttribute(name, value) { this.attributes[name] = value }
  hasAttribute(name) { return name in this.attributes }
  removeAttribute(name) { delete this.attributes[name] }
  append(...children) {
    for (const child of children) {
      child.parent = this
      this.children.push(child)
    }
  }

  before(child) {
    child.parent = this.parent
    this.parent.children.splice(this.parent.children.indexOf(this), 0, child)
  }

  remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1) }
  querySelectorAll(selector) { return this.children.filter(child => `.${child.className}` === selector) }
}

globalThis.document = { createElement: () => new FakeElement() }

// The marker and the frames move with a translation from the strip's start.
const x = element => parseFloat(/translateX\((.+)px\)/.exec(element.style.transform)[1])

const COLUMNS = 10
const tile = (index, extra = {}) => ({
  uris: ['https://example.test/sprite.jpg#xywh=0,0,160,90'],
  startTime: index,
  duration: 1,
  width: 160,
  height: 90,
  positionX: index % COLUMNS * 160,
  positionY: Math.floor(index / COLUMNS) * 90,
  ...extra,
})

function fixture(getThumbnails = async (_, time) => tile(Math.floor(time))) {
  const videoContainer = Object.assign(new FakeElement(), { getBoundingClientRect: () => ({ height: 400 }) })
  const seekBar = {
    container: new FakeElement(),
    bar: { min: '0', max: '30', getBoundingClientRect: () => ({ width: 700 }) },
    getBarRect() { return this.bar.getBoundingClientRect() },
    controls: { getVideoContainer: () => videoContainer },
    player: { getImageTracks: () => [{}], getThumbnails },
  }
  const filmstrip = new SeekFilmstrip(seekBar)
  const frames = () => filmstrip.element.querySelectorAll('.ft-seek-filmstrip-frame')
  return { seekBar, filmstrip, frames }
}

test('frames scroll so the storyboard tile closest to the time sits under the marker', async () => {
  const { seekBar, filmstrip, frames } = fixture()
  await filmstrip.show(10.75)
  assert.equal(seekBar.container.classList.contains('ft-seek-filmstrip-active'), true)
  // Seven frames span the bar: each second is 100px wide and 56.25px high.
  assert.equal(seekBar.container.style.getPropertyValue('--ft-seek-filmstrip-height'), '56.25px')
  const markerX = 6 + 10.75 / 30 * 688
  assert.equal(x(filmstrip.marker), markerX)

  const lefts = frames().map(x)
  assert.deepEqual(lefts.toSorted((a, b) => a - b), [8, 9, 10, 11, 12, 13, 14, 15].map(second => markerX + (second - 0.5 - 10.75) * 100))
  const current = frames().find(frame => x(frame) <= markerX && markerX < x(frame) + 100)
  const image = current.firstElementChild
  assert.equal(image.style.backgroundImage, 'url("https://example.test/sprite.jpg")')
  // A tile shows its first moment, so the one for 11 seconds is closer than the one for 10.
  assert.equal(image.style.backgroundPosition, '-160px -90px')
  assert.equal(image.style.width, '160px')
  assert.equal(image.style.transform, `scale(${100 / 160}, ${56.25 / 90})`)

  await filmstrip.show(1)
  const startMarkerX = 6 + 1 / 30 * 688
  assert.deepEqual(frames().map(x).toSorted((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8].map(second => startMarkerX + (second - 0.5 - 1) * 100), 'Frames before the start are dropped')
  filmstrip.hide()
  assert.equal(seekBar.container.classList.contains('ft-seek-filmstrip-active'), false)
})

test('late thumbnails cannot replace a newer preview', async () => {
  let delay = 20
  const { filmstrip, frames } = fixture((_, time) => {
    const wait = delay
    return new Promise(resolve => setTimeout(() => resolve(tile(Math.floor(time))), wait))
  })
  const older = filmstrip.show(5)
  delay = 0
  const newer = filmstrip.show(20)
  await Promise.all([older, newer])
  assert.equal(x(filmstrip.marker), 6 + 20 / 30 * 688)
  assert.ok(frames().some(frame => frame.firstElementChild.style.backgroundPosition === '0px -180px'), 'The 20 second tile is shown')
  assert.ok(!frames().some(frame => frame.firstElementChild.style.backgroundPosition === '-500px 0px'), 'The 5 second tile is not')
})

test('the end of the video keeps the last storyboard frame', async () => {
  // Like most storyboards, nothing covers the exact end of the seek range.
  const { seekBar, filmstrip, frames } = fixture(async (_, time) => time < 30 ? tile(Math.floor(time)) : null)
  await filmstrip.show(30)
  assert.equal(seekBar.container.classList.contains('ft-seek-filmstrip-active'), true)
  const markerX = 6 + 688
  const last = frames().find(frame => x(frame) <= markerX && markerX <= x(frame) + 100)
  assert.equal(last.firstElementChild.style.backgroundPosition, '-1440px -180px')
})

test('individual frame images cover their frame without a sprite crop', async () => {
  const { frames, filmstrip } = fixture(async (_, time) => tile(Math.floor(time), { width: 0, height: 0, uris: ['https://example.test/frame.jpg'] }))
  await filmstrip.show(10)
  const image = frames()[0].firstElementChild
  assert.equal(image.style.backgroundSize, 'cover')
  assert.equal(image.style.width, '100%')
  assert.equal(image.style.transform, '')
})

for (const [name, thumbnail] of [
  ['missing', null],
  ['embedded MJPEG', tile(0, { codecs: 'mjpg' })],
  ['offline', tile(0, { uris: ['offline:frame'] })],
]) {
  test(`${name} storyboards leave the single Shaka preview in place`, async () => {
    const { seekBar, filmstrip } = fixture(async () => thumbnail)
    await filmstrip.show(10)
    assert.equal(seekBar.container.classList.contains('ft-seek-filmstrip-active'), false)
  })
}
