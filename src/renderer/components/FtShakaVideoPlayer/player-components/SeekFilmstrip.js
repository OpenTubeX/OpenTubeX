import { findNearestFrame, getStoryboardFrame, setFrameImage } from '../../../helpers/player/storyboardFrame.js'

// Keep in sync with Shaka's @thumb-size, which positions its own preview.
export const THUMB_SIZE = 12
const MIN_FRAME_WIDTH = 96
const FRAMES_PER_BAR = 7
const MAX_PLAYER_HEIGHT_FRACTION = 0.25

/**
 * A strip of consecutive storyboard frames above the seek bar, scrolled so the
 * frame under the marker is the one closest to the previewed time.
 */
export class SeekFilmstrip {
  /**
   * @param {import('shaka-player').default.ui.SeekBar} seekBar
   */
  constructor(seekBar) {
    this.seekBar = seekBar
    this.element = document.createElement('div')
    this.element.className = 'ft-seek-filmstrip'
    this.element.setAttribute('aria-hidden', 'true')
    this.marker = document.createElement('div')
    this.marker.className = 'ft-seek-filmstrip-marker'
    // The marker and the frames move with transforms, which leave the strip's layout alone.
    this.marker.style.left = '0px'
    this.hint = document.createElement('div')
    this.hint.className = 'ft-seek-filmstrip-hint'
    this.hintLabel = document.createElement('span')
    this.hintLabel.className = 'ft-seek-filmstrip-hint-label'
    this.hint.append(this.hintLabel)
    this.element.append(this.marker, this.hint)
    seekBar.container.append(this.element)
    /** @type {Map<number, Promise<object | null>>} */
    this.frames = new Map()
    this.generation = 0
    /**
     * The player's height while the strip is shown, which the seek bar forgets
     * on resizes. Reading it on every move would lay out the page after the
     * previous move's writes.
     * @type {number | null}
     */
    this.playerHeight = null
    /** @type {string | null} */
    this.height = null
  }

  /**
   * @param {number} time
   * @param {number} [markerX] keeps the marker in place, scrolling the frames instead
   */
  async show(time, markerX) {
    const request = ++this.generation
    const { bar, container, controls } = this.seekBar
    const min = Number(bar.min)
    const max = Number(bar.max)
    // Like Shaka's own preview, stay inside the last storyboard frame at the end,
    // which usually ends on a whole second.
    const current = await findNearestFrame(time => this.getFrame(time), Math.max(min, Math.min(Math.floor(max) - 0.001, time)))
    if (request !== this.generation) return
    if (!isUsableFrame(current)) {
      this.hide()
      return
    }

    const width = this.seekBar.getBarRect().width
    const aspectRatio = current.width && current.height ? current.width / current.height : 16 / 9
    this.playerHeight ??= controls.getVideoContainer().getBoundingClientRect().height
    const playerHeight = this.playerHeight
    const height = Math.min(Math.max(width / FRAMES_PER_BAR, MIN_FRAME_WIDTH) / aspectRatio, playerHeight * MAX_PLAYER_HEIGHT_FRACTION)
    const frameWidth = height * aspectRatio
    markerX ??= THUMB_SIZE / 2 + (max > min ? (time - min) / (max - min) : 0) * (width - THUMB_SIZE)

    const count = Math.ceil(width / frameWidth) + 1
    const [before, after] = await Promise.all([this.walk(current, -1, count), this.walk(current, 1, count)])
    if (request !== this.generation) return
    const thumbnails = [...before.reverse(), current, ...after]
    // The last frame's time is often cut short by the end of the video.
    const interval = Math.max(...thumbnails.map(thumbnail => thumbnail.duration))
    const pixelsPerSecond = frameWidth / interval
    const samples = thumbnails.map(thumbnail => ({ thumbnail, time: thumbnail.startTime }))
    // Repeat the last frame when the video goes on past it.
    const last = thumbnails.at(-1)
    if (last.startTime + interval / 2 < max) samples.push({ thumbnail: last, time: last.startTime + interval })
    const frames = samples
      .map(sample => ({
        thumbnail: sample.thumbnail,
        // A frame shows the video at its start time, so center it there.
        left: markerX + (sample.time - interval / 2 - time) * pixelsPerSecond,
      }))
      .filter(frame => frame.left + frameWidth > 0 && frame.left < width)
    this.pixelsPerSecond = pixelsPerSecond

    // The strip's height is inherited by the seek bar's subtree, so set it only when it changes.
    if (this.height !== `${height}px`) {
      this.height = `${height}px`
      container.style.setProperty('--ft-seek-filmstrip-height', this.height)
      // The strip's bounds change with it.
      this.seekBar.stripRect = null
    }
    if (!container.classList.contains('ft-seek-filmstrip-active')) container.classList.add('ft-seek-filmstrip-active')
    // For the player's overlays that make way for the strip (`controlBar.css`, `fullscreen.css`).
    const videoContainer = controls.getVideoContainer()
    if (!videoContainer.hasAttribute('data-seek-filmstrip-active')) videoContainer.setAttribute('data-seek-filmstrip-active', '')
    this.marker.style.transform = `translateX(${markerX}px)`
    const elements = [...this.element.querySelectorAll('.ft-seek-filmstrip-frame')]
    frames.forEach((frame, index) => {
      let element = elements[index]
      if (!element) {
        element = document.createElement('div')
        element.className = 'ft-seek-filmstrip-frame'
        element.style.left = '0px'
        element.append(document.createElement('div'))
        this.marker.before(element)
      }
      element.style.transform = `translateX(${frame.left}px)`
      const elementWidth = `${frameWidth}px`
      if (element.style.width !== elementWidth) element.style.width = elementWidth
      setFrameImage(element.firstElementChild, frame.thumbnail, frameWidth, height)
    })
    for (const element of elements.slice(frames.length)) element.remove()
  }

  hide() {
    this.generation++
    this.frames.clear()
    this.playerHeight = null
    this.pixelsPerSecond = 0
    this.seekBar.container.classList.remove('ft-seek-filmstrip-active')
    this.seekBar.controls.getVideoContainer().removeAttribute('data-seek-filmstrip-active')
  }

  /**
   * Collects up to `count` consecutive frames before (-1) or after (1) a frame.
   * @param {object} frame
   * @param {-1 | 1} direction
   * @param {number} count
   */
  async walk(frame, direction, count) {
    const { min, max } = this.seekBar.bar
    const frames = []
    while (frames.length < count) {
      // Shaka snaps times within 0.01% of a sprite tile's start to that tile,
      // which can swallow a fixed step back on long tiles. Earlier tiles are
      // never shorter than later ones, so aim for the previous tile's middle.
      const time = direction === 1 ? frame.startTime + frame.duration + 0.001 : frame.startTime - frame.duration / 2
      if (time < Number(min) || time > Number(max)) break
      const next = await this.getFrame(time)
      if (!isUsableFrame(next) || next.startTime === frame.startTime) break
      frames.push(next)
      frame = next
    }
    return frames
  }

  /**
   * Storyboard frames do not change during one preview, so each is looked up once.
   * @param {number} time
   */
  getFrame(time) {
    const key = Math.round(time * 1000)
    if (!this.frames.has(key)) this.frames.set(key, getStoryboardFrame(this.seekBar.player, time))
    return this.frames.get(key)
  }
}

/**
 * @param {object | null} thumbnail
 */
function isUsableFrame(thumbnail) {
  return thumbnail?.duration > 0 && Number.isFinite(thumbnail.duration)
}
