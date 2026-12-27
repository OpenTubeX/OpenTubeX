import shaka from 'shaka-player'
import i18n from '../../../i18n/index'
import store from '../../../store/index'
import { keepControlsShown } from '../../../helpers/player/keepControlsShown'
import { updateSponsorBlockSeekBarState } from '../../../helpers/player/sponsorBlockSeekBar'
import { applyAnimationSpeed } from '../../../helpers/animationSpeed'
import { isReducedMotionEnabled } from '../../../helpers/reducedMotion'
import { SeekFilmstrip, THUMB_SIZE } from './SeekFilmstrip'

// Pointer movement after pressing the bar that turns a tap into a drag.
const DRAG_THRESHOLD = 4
// How much finer than the seek bar the filmstrip must be to offer precise seeking.
const PRECISE_MIN_ZOOM = 2

export class SeekPreviewBar extends shaka.ui.SeekBar {
  constructor(parent, controls) {
    super(parent, controls)
    /** @private @type {number | null} */
    this.previewTime = null
    /** @private @type {number | null} */
    this.dragStartValue = null
    /** @private */
    this.mousePressed = false
    /**
     * Whether a finger or a mouse makes the current change, rather than a key or a screen reader.
     * @private
     */
    this.pointerChange = false
    /**
     * Whether a mouse drag keeps the controls shown.
     * @private
     */
    this.keepingControlsShown = false
    /** @private */
    this.filmstripShown = false
    /** @private */
    this.filmstrip = new SeekFilmstrip(this)
    /** @private @type {{ x: number, y: number } | null} */
    this.pointer = null
    /**
     * Like YouTube, pulling the pointer up past the filmstrip's middle scrubs at its scale.
     * @private @type {{ x: number, time: number, markerX: number, secondsPerPixel: number } | null}
     */
    this.precise = null
    /** @private */
    this.lastDragValue = 0
    /** @private */
    this.cancelTime = 0
    /** @private */
    this.cancelled = false
    /**
     * Shaka seeks to a keyboard change after a short delay, during which its
     * playback updates would move the thumb back to the current time.
     * @private @type {number | null}
     */
    this.keyboardSeekTime = null
    /**
     * The bar's and the filmstrip's bounds during a drag or preview. Reading
     * them on every move would lay out the page after the previous move's writes.
     * @private @type {DOMRect | null}
     */
    this.barRect = null
    /** @private @type {DOMRect | null} */
    this.stripRect = null

    this.eventManager.listen(controls, 'seekpreviewchange', event => {
      const wasPreviewing = this.previewTime !== null
      this.previewTime = event.time
      // Reveal the controls before seeking starts: Shaka only keeps them up for
      // a paused video while it is not seeking, and the touch has not moved yet.
      if (!wasPreviewing && this.previewTime !== null) controls.showUI()
      controls.setSeeking(this.previewTime !== null)
      this.setValue(this.previewTime ?? this.video.currentTime)
      this.update()
      if (this.previewTime !== null && event.showPreview) {
        if (!wasPreviewing) this.cancelPreviewHiding()
        this.showSeekPreview()
      } else {
        this.hideSeekPreview()
        // Without the filmstrip, the swipe's single thumbnail stays up.
        if (wasPreviewing) this.hidePreviewTime()
      }
    })
    this.eventManager.listen(this.player, 'unloading', () => this.hideSeekPreview())
    this.eventManager.listen(window, 'resize', () => this.clearLayoutCache())
    // Bounds are relative to the viewport, so a scroll, such as with the wheel
    // during a drag, moves them. Measure again on the next read.
    this.eventManager.listen(document, 'scroll', () => {
      this.barRect = null
      this.stripRect = null
    }, { capture: true, passive: true })
    // The popularity graph, which can arrive during a drag, moves the filmstrip.
    this.eventManager.listen(this.container, 'ft-seek-bar-layout-change', () => this.clearLayoutCache())
    // Mouse and touch changes prevent the native input, so only keys move the bar natively.
    this.eventManager.listen(this.bar, 'input', () => {
      if (this.video.duration) this.keyboardSeekTime = this.getValue()
    })
    this.eventManager.listen(this.video, 'seeking', () => {
      if (this.keyboardSeekTime === null) return
      this.keyboardSeekTime = null
      // Another seek can start before Shaka's delayed one, which seeks to the bar's value.
      this.setValue(this.video.currentTime)
    })
    this.eventManager.listen(this.container, 'pointerdown', event => {
      this.mousePressed = event.pointerType !== 'touch'
    }, true)
    // Shaka reads the pointer only for its x position, so track it before Shaka does.
    for (const type of ['pointermove', 'pointerup']) {
      this.eventManager.listen(window, type, event => {
        this.pointer = { x: event.clientX, y: event.clientY }
      }, true)
    }
    // Like YouTube's "Exit precise seeking", Escape returns to where the drag started.
    // Shaka ends a drag when the focused bar loses focus.
    this.eventManager.listen(window, 'keydown', event => {
      if (event.key !== 'Escape' || !this.filmstripShown || this.dragStartValue === null || document.activeElement !== this.bar) return
      event.preventDefault()
      event.stopPropagation()
      this.cancelled = true
      this.bar.blur()
    }, true)
  }

  /**
   * Playback updates must not move the thumb away from the gesture's target.
   * @param {number} time
   */
  setValue(time) {
    super.setValue(this.previewTime ?? this.keyboardSeekTime ?? time)
  }

  /**
   * Shaka sets the range eight times a second. Setting an unchanged min or
   * max still repaints the bar, which keeps a paused player drawing frames.
   * @param {number} min
   * @param {number} max
   */
  setRange(min, max) {
    if (this.bar.min === String(min) && this.bar.max === String(max)) return
    super.setRange(min, max)
  }

  update() {
    super.update()
    updateSponsorBlockSeekBarState(this.container)
  }

  /**
   * The bar's bounds, measured once per drag or preview.
   * @returns {DOMRect}
   */
  getBarRect() {
    this.barRect ??= this.bar.getBoundingClientRect()
    return this.barRect
  }

  /**
   * The filmstrip's bounds, measured once it has rendered.
   * @private
   * @returns {DOMRect}
   */
  getStripRect() {
    if (this.stripRect) return this.stripRect
    const rect = this.filmstrip.element.getBoundingClientRect()
    if (rect.height > 0) this.stripRect = rect
    return rect
  }

  /** @private */
  clearLayoutCache() {
    this.barRect = null
    this.stripRect = null
    this.filmstrip.playerHeight = null
  }

  onChangeStart(fromTouchEvent) {
    this.clearLayoutCache()
    if (fromTouchEvent) this.cancelPreviewHiding()
    this.cancelTime = this.video.currentTime
    this.pointerChange = fromTouchEvent || this.mousePressed
    super.onChangeStart(fromTouchEvent)
    this.dragStartValue = this.getValue()
    this.lastDragValue = this.getValue()
    if (this.mousePressed) {
      // Keep the controls up while dragging, even when the pointer leaves the player or rests.
      this.keepingControlsShown = true
      keepControlsShown(this.controls, 'seekDrag', true)
    }
    this.mousePressed = false
  }

  // Notify after Shaka updates the preview text for mouse, touch and keyboard.
  onChange() {
    this.markPreviewing()
    this.applyPreciseSeek()
    super.onChange()
    // A tap only seeks; dragging the thumb shows the filmstrip.
    if (this.dragStartValue !== null && !this.filmstripShown && store.getters.getShowSeekBarFilmstrip) {
      const range = Number(this.bar.max) - Number(this.bar.min)
      const distance = Math.abs(this.getValue() - this.dragStartValue) / range * this.getBarRect().width
      this.filmstripShown = distance >= DRAG_THRESHOLD
    }
    if (this.filmstripShown) {
      // The strip's scale is only known once it has rendered.
      this.filmstrip.show(this.getValue(), this.precise?.markerX).then(() => this.updateHint())
    }
    this.dispatchValueChange()
    if (this.precise) {
      // Keep the time, now with any labels the event added, above the fixed marker.
      // Like Shaka, center and clamp it with a transform, whose percentages are
      // its own width, so that this doesn't measure the label Shaka just changed.
      const preview = this.container.querySelector('.shaka-player-ui-thumbnail-container')
      preview.style.left = '0px'
      preview.style.transform = `translateX(clamp(0px, calc(${this.precise.markerX}px - 50%), calc(${this.getBarRect().width}px - 100%)))`
    }
    this.lastDragValue = this.getValue()
  }

  /**
   * Touch never hovers the bar, so mark the player for the styles that show the
   * popularity graph and move overlays out of the preview's way.
   * @private
   */
  markPreviewing() {
    const player = this.controls.getVideoContainer()
    if (!player.hasAttribute('data-seek-previewing')) player.setAttribute('data-seek-previewing', '')
  }

  /** @private */
  updateHint() {
    // A resize can make the strip no finer than the bar, but the drag stays precise.
    const available = this.filmstripShown && (this.precise !== null || this.isPreciseFiner())
    const { hint, hintLabel } = this.filmstrip
    if (available) {
      const wasPrecise = this.container.classList.contains('ft-seek-filmstrip-precise')
      const switched = this.container.classList.contains('ft-seek-filmstrip-pullable') && wasPrecise !== (this.precise !== null)
      hintLabel.textContent = hintLabel.dataset.label = this.precise
        ? i18n.global.t('Video.Player.Precise seeking, drag down to exit')
        : i18n.global.t('Video.Player.Pull up for precise seeking')
      // Fills from the strip's bottom, where precise seeking ends, to its middle, where it starts.
      const strip = this.getStripRect()
      const progress = this.pointer ? (strip.bottom - this.pointer.y) / (strip.height / 2) : 0
      hint.style.setProperty('--ft-seek-precise-progress', String(Math.min(1, Math.max(0, progress))))
      if (switched && !isReducedMotionEnabled()) {
        applyAnimationSpeed(hint.animate({ scale: [1, 1.08, 1] }, { duration: 240, easing: 'ease-out' }))
        // The new label follows the pointer: up into precise seeking, down out of it.
        const offset = this.precise ? '100%' : '-100%'
        applyAnimationSpeed(hintLabel.animate({ translate: [`0 ${offset}`, '0 0'], opacity: [0, 1] }, { duration: 200, easing: 'ease-out' }))
      }
    }
    this.container.classList.toggle('ft-seek-filmstrip-pullable', available)
    this.container.classList.toggle('ft-seek-filmstrip-precise', available && this.precise !== null)
  }

  /**
   * Shaka has just set the value from the pointer's x position; while the
   * pointer is pulled up onto the filmstrip, move by the strip's scale instead.
   * @private
   */
  applyPreciseSeek() {
    if (!this.filmstripShown || this.dragStartValue === null || !this.pointer) return
    const strip = this.getStripRect()
    // Dragging back below the strip returns to Shaka's value from the pointer's x position.
    // Starting higher up than that leaves room to move without toggling back and forth.
    if (this.precise && this.pointer.y >= strip.bottom) {
      this.precise = null
      this.updateHint()
      return
    }
    if (!this.precise) {
      if (!this.isPreciseFiner() || this.pointer.y > strip.top + strip.height / 2) return
      const { pixelsPerSecond } = this.filmstrip
      // Start where the previous move left the thumb: Shaka has already mapped this
      // move's x onto the bar, and the strip may still be rendering an older time.
      const time = this.lastDragValue
      const markerX = this.getThumbClientX(time) - this.getBarRect().left
      this.precise = { x: this.pointer.x, time, markerX, secondsPerPixel: 1 / pixelsPerSecond }
    }
    const time = this.precise.time + (this.pointer.x - this.precise.x) * this.precise.secondsPerPixel
    this.bar.value = String(Math.min(Number(this.bar.max), Math.max(Number(this.bar.min), time)))
  }

  /**
   * Short storyboards with only a few frames leave the filmstrip no finer than the bar.
   * @private
   */
  isPreciseFiner() {
    const range = Number(this.bar.max) - Number(this.bar.min)
    const barPixelsPerSecond = (this.getBarRect().width - THUMB_SIZE) / range
    return this.filmstrip.pixelsPerSecond >= barPixelsPerSecond * PRECISE_MIN_ZOOM
  }

  onChangeEnd() {
    if (this.cancelled) {
      this.bar.value = String(this.cancelTime)
    } else {
      this.applyPreciseSeek()
    }
    this.cancelled = false
    super.onChangeEnd()
    this.dragStartValue = null
    this.hideSeekPreview()
    this.clearLayoutCache()
    // Shaka hides the time after a touch, a key press, and once a mouse leaves
    // the bar, but would keep it up after a change by a screen reader.
    if (!this.pointerChange) this.hidePreviewTime()
    if (this.stopKeepingControlsShown()) {
      // Shaka hides the time when the pointer leaves the bar, which the drag may already have done.
      if (!this.container.matches(':hover')) this.hidePreviewTime()
      // Hide as if the pointer had just left when the drag ends outside the player.
      if (this.controls.getVideoContainer().matches(':hover')) {
        this.controls.showUI()
      } else {
        this.controls.hideUI()
      }
    }
  }

  release() {
    // Rebuilding the controls mid-drag removes the listeners that would end the
    // drag. End it as a release would: the controls' seeking state outlives this
    // bar, and while it is set, play and pause no longer apply to the video.
    // A rebuild empties the controls before releasing the bar. Destroying them
    // releases it in place, after stopping the timers that ending a drag uses,
    // even when Vue has already removed the whole player from the page.
    if (this.dragStartValue !== null && !this.controls.getControlsContainer()?.contains(this.bar)) this.onChangeEnd()
    // The new config copies the old one.
    this.stopKeepingControlsShown()
    // The preview leaves with this bar, along with its marks on the player.
    this.controls.getVideoContainer().removeAttribute('data-seek-previewing')
    this.filmstrip.hide()
    super.release()
  }

  /**
   * @private
   * @returns {boolean} whether a mouse drag was keeping the controls shown
   */
  stopKeepingControlsShown() {
    if (!this.keepingControlsShown) return false
    keepControlsShown(this.controls, 'seekDrag', false)
    this.keepingControlsShown = false
    return true
  }

  /** @private */
  showSeekPreview() {
    this.markPreviewing()
    const time = this.getValue()
    // Shaka only exposes its time preview through hovering, so hover the thumb.
    // Events can truncate clientX to whole pixels, which can be seconds apart.
    // Aim a millisecond late: converting back from pixels can land just below
    // a whole second, which Shaka's label would round down.
    const hover = new PointerEvent('pointermove', { pointerId: -1, pointerType: 'mouse' })
    Object.defineProperty(hover, 'clientX', { value: this.getThumbClientX(time + 0.001) })
    this.bar.dispatchEvent(hover)
    if (store.getters.getShowSeekBarFilmstrip) {
      this.filmstripShown = true
      this.filmstrip.show(time)
    }
    this.dispatchValueChange()
  }

  /**
   * Passes the position along so that the listener doesn't measure the bar on every move.
   * @private
   */
  dispatchValueChange() {
    const time = this.getValue()
    const { left, width } = this.getBarRect()
    // Precise seeking keeps its time off the thumb's spot on the seek bar.
    const x = this.precise?.markerX ?? this.getThumbClientX(time) - left
    this.controls.dispatchEvent(new shaka.util.FakeEvent('seekbarvaluechange', { time, x, barWidth: width }))
  }

  /**
   * @private
   * @param {number} time
   */
  getThumbClientX(time) {
    const rect = this.getBarRect()
    const min = Number(this.bar.min)
    const max = Number(this.bar.max)
    const fraction = max > min ? (time - min) / (max - min) : 0
    return rect.left + THUMB_SIZE / 2 + fraction * (rect.width - THUMB_SIZE)
  }

  /** @private */
  hideSeekPreview() {
    this.precise = null
    this.pointer = null
    this.controls.getVideoContainer().removeAttribute('data-seek-previewing')
    this.clearLayoutCache()
    if (!this.filmstripShown) return
    this.filmstripShown = false
    this.container.classList.remove('ft-seek-filmstrip-pullable', 'ft-seek-filmstrip-precise')
    this.filmstrip.hide()
    // Hide the time with the filmstrip instead of letting it drop to the bar.
    this.hidePreviewTime()
  }

  /**
   * Shaka hides the time shortly after a touch ends, even when the next drag or
   * swipe is already showing it again. Only leaving the bar clears that timer,
   * which also makes Shaka forget a hovering mouse, so call this only for touches.
   * @private
   */
  cancelPreviewHiding() {
    this.container.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }))
  }

  /** @private */
  hidePreviewTime() {
    const preview = this.container.querySelector('.shaka-player-ui-thumbnail-container')
    if (preview) preview.style.visibility = 'hidden'
  }
}

shaka.ui.Controls.registerSeekBar({
  create: (parent, controls) => new SeekPreviewBar(parent, controls),
})
