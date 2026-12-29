import shaka from 'shaka-player'
import { Fragment, h, render } from 'vue'
import { FtIcon } from '@opentubex/icons'

import i18n from '../../../i18n/index'
import { isReducedMotionEnabled } from '../../../helpers/reducedMotion'
import { getQuickPlaybackRateLabel } from '../../../helpers/player/quickPlaybackRateLabel'

/**
 * @typedef {{ speed: number, name?: string }} QuickPlaybackRateOption
 */

/**
 * @typedef {object} PlaybackRates
 * @property {() => QuickPlaybackRateOption[]} getOptions
 * @property {() => number} getCurrent
 * @property {(rate: number) => void} setCurrent
 * @property {() => number | null} getSavedForChannel
 * @property {() => boolean} canSaveForChannel
 * @property {() => void} saveForChannel
 * @property {() => void} removeForChannel
 */

export class QuickPlaybackRateBar extends shaka.ui.Element {
  /**
   * @param {PlaybackRates} rates
   * @param {EventTarget} events
   * @param {HTMLElement} parent
   * @param {shaka.ui.Controls} controls
   */
  constructor(rates, events, parent, controls) {
    super(parent, controls)

    /** @private */
    this.rates_ = rates

    /** @private */
    this.root_ = document.createElement('div')
    this.root_.classList.add('ft-quick-playback-rate-bar', 'shaka-no-propagation')

    /** @private */
    this.saveButton_ = document.createElement('button')
    this.saveButton_.classList.add('ft-quick-playback-rate-button', 'ft-quick-playback-rate-save')
    this.saveButton_.type = 'button'
    this.root_.appendChild(this.saveButton_)

    /** @private @type {Array<{speed: number, name?: string, button: HTMLButtonElement}>} */
    this.rateButtons_ = []

    /** @private @type {number | null} */
    this.scrollTarget_ = null

    this.parent.appendChild(this.root_)

    this.eventManager.listen(this.root_, 'scrollend', () => {
      this.scrollTarget_ = null
    })

    this.eventManager.listen(this.root_, 'wheel', (event) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey) {
        return
      }

      const maximum = this.root_.scrollWidth - this.root_.clientWidth
      // A pixel is rounding at fractional UI scales. Without overflow, the page scrolls.
      if (maximum <= 1) return

      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? this.root_.clientWidth : 1

      // Accumulate ticks against the destination while the animation is running.
      // Clamp it first in case the presets or available width changed.
      const target = Math.min(Math.max(this.scrollTarget_ ?? this.root_.scrollLeft, 0), maximum)
      this.scrollTarget_ = Math.min(Math.max(target + delta * unit, 0), maximum)
      // Keep the actual fractional offset at a boundary at non-100% UI scales.
      if (this.scrollTarget_ !== target) {
        this.root_.scrollTo({
          left: this.scrollTarget_,
          behavior: isReducedMotionEnabled() ? 'instant' : 'smooth'
        })
      }

      // Keep wheel input inside the bar even at its ends.
      event.preventDefault()
      event.stopPropagation()
    }, { passive: false })

    this.eventManager.listen(this.saveButton_, 'click', () => {
      if (this.saveButton_.dataset.remove === 'true') rates.removeForChannel()
      else rates.saveForChannel()
    })

    this.eventManager.listen(this.player, 'ratechange', () => {
      this.updateButtonStates_()
    })

    this.eventManager.listen(this.video, 'ratechange', () => {
      this.updateButtonStates_()
    })

    this.eventManager.listen(events, 'quickPlaybackRateBarStateChanged', () => {
      this.rebuildRateButtons_()
    })

    this.rebuildRateButtons_()
  }

  /** @private */
  rebuildRateButtons_() {
    for (const { button } of this.rateButtons_) {
      button.remove()
    }

    this.rateButtons_ = []

    for (const { speed, name } of this.rates_.getOptions()) {
      const button = document.createElement('button')
      button.classList.add('ft-quick-playback-rate-button')
      button.type = 'button'
      button.dataset.rate = String(speed)

      button.addEventListener('click', () => {
        this.rates_.setCurrent(speed)
        this.updateButtonStates_()
      })

      this.rateButtons_.push({ speed, name, button })
      this.root_.appendChild(button)
    }

    this.updateLocalizedStrings()
  }

  /** @override */
  updateLocalizedStrings() {
    for (const { speed, name, button } of this.rateButtons_) {
      button.textContent = button.title = button.ariaLabel = getQuickPlaybackRateLabel(speed, name, i18n.global.t)
    }
    this.updateButtonStates_()
  }

  /** @private */
  updateButtonStates_() {
    const currentRate = this.rates_.getCurrent()
    const savedRate = this.rates_.getSavedForChannel()

    const remove = savedRate != null && this.isSameRate_(currentRate, savedRate)
    this.saveButton_.dataset.remove = String(remove)
    const label = remove ? i18n.global.t('Delete') : i18n.global.t('Video.Player.Set Default')
    this.saveButton_.title = remove ? i18n.global.t('Settings.Channel Settings.Forget Value') : i18n.global.t('Video.Save Channel Playback Speed')
    this.saveButton_.ariaLabel = this.saveButton_.title
    render(h(Fragment, null, [
      h(FtIcon, { icon: ['fas', remove ? 'trash' : 'floppy-disk'], 'aria-hidden': 'true' }),
      h('span', label)
    ]), this.saveButton_)

    this.saveButton_.classList.toggle('shaka-hidden', !this.rates_.canSaveForChannel())

    for (const { speed, button } of this.rateButtons_) {
      const isCurrentRate = this.isSameRate_(currentRate, speed)
      const isSavedRate = savedRate != null && this.isSameRate_(savedRate, speed)

      button.classList.toggle('is-current-rate', isCurrentRate)
      button.classList.toggle('is-channel-default-rate', isSavedRate)
      button.ariaPressed = String(isCurrentRate)
    }
  }

  release() {
    render(null, this.saveButton_)
    super.release()
  }

  /**
   * @private
   * @param {number | null | undefined} a
   * @param {number | null | undefined} b
   * @returns {boolean}
   */
  isSameRate_(a, b) {
    return Number.isFinite(a) &&
      Number.isFinite(b) &&
      Math.abs(a - b) < 0.01
  }
}
