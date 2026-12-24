import shaka from 'shaka-player'
import { watch } from 'vue'

import i18n from '../../../i18n/index'
import { PlayerIcons } from '../../../../constants'
import { setPressed } from '../../../helpers/player/toggleState'
import { appendMenuSwitch } from './menuSwitch'

export class VoiceOverTranslationButton extends shaka.ui.Element {
  /**
   * @param {import('vue').Ref<string>} state
   * @param {import('vue').Ref<boolean>} enabled
   * @param {() => void} toggle
   * @param {EventTarget} events
   * @param {HTMLElement} parent
   * @param {shaka.ui.Controls} controls
   */
  constructor(state, enabled, toggle, events, parent, controls) {
    super(parent, controls)

    this.state_ = state
    this.enabled_ = enabled
    this.toggle_ = toggle

    this.button_ = document.createElement('button')
    this.button_.classList.add('voice-over-translation-button', 'shaka-no-propagation', 'shaka-tooltip')
    this.icon_ = new shaka.ui.Icon(this.button_, PlayerIcons.RECORD_VOICE_OVER_FILLED)

    const label = document.createElement('label')
    label.classList.add(
      'shaka-overflow-button-label',
      'shaka-overflow-menu-only',
      'shaka-simple-overflow-button-label-inline'
    )

    this.nameSpan_ = document.createElement('span')
    label.appendChild(this.nameSpan_)

    this.currentState_ = document.createElement('span')
    this.currentState_.classList.add('shaka-current-selection-span')
    label.appendChild(this.currentState_)

    this.button_.appendChild(label)

    /** @private */
    this.menuSwitch_ = appendMenuSwitch(this.button_)

    this.parent.appendChild(this.button_)

    this.eventManager.listen(this.button_, 'click', this.toggle_)
    this.eventManager.listen(events, 'localeChanged', () => this.update_())

    this.stopStateWatch_ = watch([this.state_, this.enabled_], () => this.update_())
    this.update_()
  }

  release() {
    this.stopStateWatch_()
    this.menuSwitch_.release()
    super.release()
  }

  update_() {
    const label = i18n.global.t('Settings.Player Settings.Voice-over Translation.Title')
    let stateLabel

    if (this.state_.value === 'loading') {
      stateLabel = i18n.global.t('Video.Player.Voice-over Translation.Cancel')
    } else if (this.state_.value === 'error') {
      stateLabel = i18n.global.t('Video.Player.Voice-over Translation.Retry')
    } else if (this.state_.value === 'ready') {
      stateLabel = this.localization.resolve(this.enabled_.value ? 'ON' : 'OFF')
    } else {
      stateLabel = i18n.global.t('Video.Player.Voice-over Translation.Start')
    }

    this.nameSpan_.textContent = label
    this.currentState_.textContent = stateLabel
    // Only `On` and `Off` become a switch, not the actions before them.
    this.menuSwitch_.setShown(this.state_.value === 'ready')
    this.button_.ariaLabel = `${label}: ${stateLabel}`
    setPressed(this.button_, this.enabled_.value)
    this.button_.classList.toggle('voice-over-translation-loading', this.state_.value === 'loading')
  }

  /** @private */
  updateVisibility_() {
    this.button_.classList.toggle('shaka-hidden', this.isSubMenuOpened)
  }

  /** @override */
  checkAvailability() {
    this.updateVisibility_()
  }
}
