import shaka from 'shaka-player'
import { watch } from 'vue'

import i18n from '../../../i18n/index'
import { PlayerIcons } from '../../../../constants'
import { setPressed } from '../../../helpers/player/toggleState'
import { appendMenuSwitch } from './menuSwitch'
import { appendOverflowLabel } from './overflowMenu'

export class VoiceOverTranslationButton extends shaka.ui.Element {
  /**
   * @param {import('vue').Ref<string>} state
   * @param {import('vue').Ref<boolean>} enabled
   * @param {() => void} toggle
   * @param {HTMLElement} parent
   * @param {shaka.ui.Controls} controls
   */
  constructor(state, enabled, toggle, parent, controls) {
    super(parent, controls)

    this.state_ = state
    this.enabled_ = enabled

    this.button_ = document.createElement('button')
    this.button_.classList.add('voice-over-translation-button', 'shaka-no-propagation', 'shaka-tooltip')
    // eslint-disable-next-line no-new
    new shaka.ui.Icon(this.button_, PlayerIcons.RECORD_VOICE_OVER_FILLED)

    const { name, state: stateSpan } = appendOverflowLabel(this.button_, true)
    this.nameSpan_ = name
    this.currentState_ = stateSpan

    /** @private */
    this.menuSwitch_ = appendMenuSwitch(this.button_)

    this.parent.appendChild(this.button_)

    this.eventManager.listen(this.button_, 'click', toggle)

    this.stopStateWatch_ = watch([this.state_, this.enabled_], () => this.updateLocalizedStrings())
    this.updateLocalizedStrings()
  }

  release() {
    this.stopStateWatch_()
    this.menuSwitch_.release()
    super.release()
  }

  /** @override */
  updateLocalizedStrings() {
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

  /** @override */
  checkAvailability() {
    this.button_.classList.toggle('shaka-hidden', this.isSubMenuOpened)
  }
}
