import shaka from 'shaka-player'
import { watch } from 'vue'

import { drawMappedIcon } from './mappedIcon'
import { appendOverflowLabel } from './overflowMenu'

/** A button that does one thing, on the control bar or as an entry of the overflow menu. */
export class ActionButton extends shaka.ui.Element {
  /**
   * @param {object} options
   * @param {string[]} options.classNames
   * @param {string | { path: string, viewBox: string }} [options.icon]
   * @param {string} [options.mappedIcon]
   * @param {() => string} options.getLabel
   * @param {() => void} options.onClick
   * @param {() => boolean} [options.isAvailable] also checked whenever the menu opens
   * @param {HTMLElement} parent
   * @param {shaka.ui.Controls} controls
   */
  constructor({ classNames, icon, mappedIcon, getLabel, onClick, isAvailable = () => true }, parent, controls) {
    super(parent, controls)

    /** @private */
    this.getLabel_ = getLabel
    /** @private */
    this.isAvailable_ = isAvailable

    /** @private */
    this.button_ = document.createElement('button')
    this.button_.classList.add(...classNames)
    const svg = new shaka.ui.Icon(this.button_, icon).getSvgElement()
    /** @private */
    this.nameSpan_ = appendOverflowLabel(this.button_).name
    this.parent.appendChild(this.button_)

    /** @private */
    this.stopIconWatch_ = mappedIcon && drawMappedIcon(svg, () => mappedIcon)
    /** @private */
    this.stopAvailabilityWatch_ = watch(isAvailable, () => this.checkAvailability())
    this.eventManager.listen(this.button_, 'click', () => onClick())

    this.updateLocalizedStrings()
    this.checkAvailability()
  }

  release() {
    this.stopIconWatch_?.()
    this.stopAvailabilityWatch_()
    super.release()
  }

  /** @override */
  updateLocalizedStrings() {
    this.nameSpan_.textContent = this.button_.ariaLabel = this.getLabel_()
  }

  /** @override */
  checkAvailability() {
    // Shaka focuses the first entry without shaka-hidden when the menu opens.
    this.button_.classList.toggle('shaka-hidden', this.isSubMenuOpened || !this.isAvailable_())
  }
}
