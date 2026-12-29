import shaka from 'shaka-player'
import { watch } from 'vue'

import { appendOverflowLabel, scheduleOverflowMenuScrollClamp } from './overflowMenu'
import { setPressed } from '../../../helpers/player/toggleState'
import { appendMenuSwitch } from './menuSwitch'

export class LoopButton extends shaka.ui.Element {
  /**
   * @param {object} options
   * @param {import('vue').Ref<boolean>} options.active
   * @param {() => boolean} options.isHiddenInMenu
   * @param {() => void} options.toggle
   * @param {HTMLElement} parent
   * @param {shaka.ui.Controls} controls
   */
  constructor({ active, isHiddenInMenu, toggle }, parent, controls) {
    super(parent, controls)

    /** @private */
    this.active_ = active

    /** @private */
    this.isHidden_ = parent.classList.contains('shaka-overflow-menu') ? isHiddenInMenu : () => false

    /** @private */
    this.button_ = document.createElement('button')
    this.button_.classList.add('loop-button', 'shaka-no-propagation', 'shaka-tooltip')

    /** @private */
    this.icon_ = new shaka.ui.Icon(this.button_, shaka.ui.Enums.MaterialDesignSVGIcons.UNLOOP)

    const { name, state } = appendOverflowLabel(this.button_, true)
    /** @private */
    this.nameSpan_ = name
    /** @private */
    this.currentState_ = state

    /** @private */
    this.menuSwitch_ = appendMenuSwitch(this.button_)

    this.parent.appendChild(this.button_)

    this.eventManager.listen(this.button_, 'click', () => toggle())
    this.eventManager.listenMulti(this.player, ['unloading', 'loaded', 'manifestupdated'], () => {
      this.checkAvailability()
    })
    this.eventManager.listen(this.video, 'durationchange', () => {
      this.checkAvailability()
    })

    /** @private */
    this.stopActiveWatch_ = watch(active, () => this.updateLocalizedStrings())
    /** @private */
    this.stopHiddenWatch_ = watch(this.isHidden_, (hidden) => {
      this.checkAvailability()
      if (hidden) scheduleOverflowMenuScrollClamp(this.parent)
    })

    this.checkAvailability()
    this.updateLocalizedStrings()
  }

  release() {
    this.stopActiveWatch_()
    this.stopHiddenWatch_()
    this.menuSwitch_.release()
    super.release()
  }

  /** @override */
  updateLocalizedStrings() {
    const active = this.active_.value
    this.nameSpan_.textContent = this.localization.resolve('LOOP')
    this.currentState_.textContent = this.localization.resolve(active ? 'ON' : 'OFF')
    // Since Shaka 5.3, LOOP is the active glyph and UNLOOP the inactive one.
    this.icon_.use(active
      ? shaka.ui.Enums.MaterialDesignSVGIcons.LOOP
      : shaka.ui.Enums.MaterialDesignSVGIcons.UNLOOP)
    this.button_.ariaLabel = this.localization.resolve(active ? 'EXIT_LOOP_MODE' : 'ENTER_LOOP_MODE')
    setPressed(this.button_, active)
  }

  /** @override */
  checkAvailability() {
    this.button_.classList.toggle('shaka-hidden', this.player.isLive() || this.isSubMenuOpened || this.isHidden_())
  }
}
