import shaka from 'shaka-player'
import { h, render, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'

import i18n from '../../../i18n/index'
import { currentIconPack } from '../../../icons/iconPackState'
import { resolveIconifyId } from '../../../icons/resolveIconifyId'

/**
 * Switches the screen of a fullscreen player between portrait and landscape.
 */
export class RotateScreenButton extends shaka.ui.Element {
  /**
   * @param {EventTarget} events
   * @param {HTMLElement} parent
   * @param {shaka.ui.Controls} controls
   * @param {import('vue').Ref<boolean>} available Whether the player is fullscreen
   */
  constructor(events, parent, controls, available) {
    super(parent, controls)

    /** @private */
    this.available_ = available

    /** @private */
    this.button_ = document.createElement('button')
    this.button_.classList.add('rotate-screen-button', 'shaka-tooltip')

    /** @private */
    this.icon_ = new shaka.ui.Icon(this.button_)
    const svg = this.icon_.getSvgElement()
    svg.setAttribute('aria-hidden', 'true')

    const label = document.createElement('label')
    label.classList.add(
      'shaka-overflow-button-label',
      'shaka-overflow-menu-only',
      'shaka-simple-overflow-button-label-inline'
    )
    /** @private */
    this.nameSpan_ = document.createElement('span')
    label.appendChild(this.nameSpan_)
    this.button_.appendChild(label)
    this.parent.appendChild(this.button_)

    /** @private */
    this.stopWatches_ = [
      watch(currentIconPack, () => {
        svg.setAttribute('viewBox', '0 0 24 24')
        render(h(Icon, { icon: resolveIconifyId('screen-rotation'), width: 24, height: 24 }), svg)
      }, { immediate: true }),
      watch(available, () => this.updateVisibility_()),
    ]

    this.eventManager.listen(this.button_, 'click', () => {
      this.controls.hideSettingsMenus()
      events.dispatchEvent(new Event('rotateScreen'))
    })
    this.eventManager.listen(events, 'localeChanged', () => this.updateLocalisedStrings_())

    this.updateLocalisedStrings_()
    this.updateVisibility_()
  }

  release() {
    for (const stop of this.stopWatches_) stop()
    render(null, this.icon_.getSvgElement())
    super.release()
  }

  /** @private */
  updateLocalisedStrings_() {
    this.nameSpan_.textContent = this.button_.ariaLabel = i18n.global.t('Video.Player.Rotate Screen')
  }

  /** @private */
  updateVisibility_() {
    // Shaka focuses the first entry without shaka-hidden when the menu opens.
    this.button_.classList.toggle('shaka-hidden', this.isSubMenuOpened || !this.available_.value)
  }

  /** @override */
  checkAvailability() {
    this.updateVisibility_()
  }
}
