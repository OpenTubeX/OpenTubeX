import shaka from 'shaka-player'
import { watch } from 'vue'

import { KeyboardShortcuts } from '../../../../constants'
import i18n from '../../../i18n/index'
import { localizeAndAddKeyboardShortcutToActionTitle } from '../../../helpers/utils'
import { formatAbRepeatTimestamp } from '../../../helpers/player/abRepeat'
import { setPressed } from '../../../helpers/player/toggleState'
import { appendOverflowLabel, scheduleOverflowMenuScrollClamp } from './overflowMenu'

export const AB_REPEAT_ICON = Object.freeze({
  path: 'M4 4h13V1l5 4-5 4V6H4V4Zm16 16H7v3l-5-4 5-4v3h13v2ZM7 10h2v5H7v-5Zm8 0h2v5h-2v-5Zm-6 1.5h6v2H9v-2Z',
  viewBox: '0 0 24 24',
})

const CLEAR_AB_REPEAT_ICON = Object.freeze({
  path: 'M7 21q-.825 0-1.412-.587T5 19V6H4V4h5V3h6v1h5v2h-1v13q0 .825-.587 1.413T17 21zM17 6H7v13h10zM9 17h2V8H9zm4 0h2V8h-2zM7 6v13z',
  viewBox: '0 0 24 24',
})

export class AbRepeatControl extends shaka.ui.Element {
  /**
   * @param {ReturnType<typeof import('../opentubex/useAbRepeat').useAbRepeat>} abRepeat
   * @param {HTMLElement} parent
   * @param {shaka.ui.Controls} controls
   */
  constructor(abRepeat, parent, controls) {
    super(parent, controls)

    /** @private */
    this.abRepeat_ = abRepeat
    const { abRepeatStart, abRepeatEnd, abRepeatEnabled, abRepeatValidation, abRepeatValidationMessage } = abRepeat
    /** @private */
    this.hadPoint_ = abRepeatStart.value !== null || abRepeatEnd.value !== null

    /** @private */
    this.button_ = this.createButton_('ab-repeat-button', AB_REPEAT_ICON)
    const { name, state } = appendOverflowLabel(this.button_, true)
    /** @private */
    this.nameSpan_ = name
    /** @private */
    this.currentState_ = state

    /** @private */
    this.clearButton_ = this.createButton_('ab-repeat-clear-button', CLEAR_AB_REPEAT_ICON)
    /** @private */
    this.clearNameSpan_ = appendOverflowLabel(this.clearButton_).name

    this.eventManager.listen(this.button_, 'click', () => this.handleRepeatAction_())
    this.eventManager.listen(this.clearButton_, 'click', () => abRepeat.clearAbRepeat())
    this.eventManager.listenMulti(this.player, ['unloading', 'loaded', 'manifestupdated'], () => {
      this.checkAvailability()
    })

    /** @private */
    this.stopStateWatch_ = watch(
      [abRepeatStart, abRepeatEnd, abRepeatEnabled, abRepeatValidation, abRepeatValidationMessage],
      () => this.updateLocalizedStrings()
    )

    this.updateLocalizedStrings()
  }

  release() {
    this.stopStateWatch_()
    super.release()
  }

  /**
   * @param {string} className
   * @param {{ path: string, viewBox: string }} icon
   * @private
   */
  createButton_(className, icon) {
    const button = document.createElement('button')
    button.type = 'button'
    button.classList.add(className, 'shaka-no-propagation', 'shaka-tooltip')
    // eslint-disable-next-line no-new
    new shaka.ui.Icon(button, icon)
    this.parent.appendChild(button)
    return button
  }

  /** @private */
  handleRepeatAction_() {
    const { abRepeatStart, abRepeatEnd, abRepeatValidation, setCurrentAbRepeatBoundary, toggleAbRepeat } = this.abRepeat_

    if (abRepeatStart.value === null) {
      this.controls.hideSettingsMenus()
      setCurrentAbRepeatBoundary('start')
    } else if (abRepeatEnd.value === null || abRepeatValidation.value !== null) {
      this.controls.hideSettingsMenus()
      setCurrentAbRepeatBoundary('end')
    } else {
      toggleAbRepeat()
    }
  }

  /** @override */
  updateLocalizedStrings() {
    const {
      abRepeatStart: start,
      abRepeatEnd: end,
      abRepeatEnabled: enabled,
      abRepeatValidation: validation,
      abRepeatValidationMessage: validationMessage,
    } = this.abRepeat_
    const startLabel = formatAbRepeatTimestamp(start.value)
    const endLabel = formatAbRepeatTimestamp(end.value)
    const valid = start.value !== null && end.value !== null && validation.value === null

    let repeatAction = i18n.global.t('Video.Player.A-B Repeat.Set Repeat Start')
    let shortcut = KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SET_AB_REPEAT_START
    if (start.value !== null && (end.value === null || validation.value !== null)) {
      repeatAction = i18n.global.t('Video.Player.A-B Repeat.Set Repeat End')
      shortcut = KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.SET_AB_REPEAT_END
    } else if (valid) {
      repeatAction = enabled.value
        ? i18n.global.t('Video.Player.A-B Repeat.Pause Repeat')
        : i18n.global.t('Video.Player.A-B Repeat.Resume Repeat')
      shortcut = ''
    }

    this.nameSpan_.textContent = repeatAction
    this.button_.ariaLabel = localizeAndAddKeyboardShortcutToActionTitle(repeatAction, shortcut)
    setPressed(this.button_, valid ? enabled.value : null)

    if (validationMessage.value) {
      this.currentState_.textContent = validationMessage.value
    } else if (valid) {
      this.currentState_.textContent = `${startLabel}–${endLabel}`
    } else if (startLabel) {
      this.currentState_.textContent = `A ${startLabel}`
    } else if (endLabel) {
      this.currentState_.textContent = `B ${endLabel}`
    } else {
      this.currentState_.textContent = i18n.global.t('Video.Player.A-B Repeat.Off')
    }

    const clearAction = i18n.global.t('Video.Player.A-B Repeat.Clear Range')
    this.clearNameSpan_.textContent = clearAction
    this.clearButton_.ariaLabel = localizeAndAddKeyboardShortcutToActionTitle(
      clearAction,
      KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.CLEAR_AB_REPEAT
    )

    this.checkAvailability()
  }

  /** @override */
  checkAvailability() {
    const unavailable = this.isSubMenuOpened || this.player.isLive()
    const hasPoint = this.abRepeat_.abRepeatStart.value !== null || this.abRepeat_.abRepeatEnd.value !== null
    this.button_.classList.toggle('shaka-hidden', unavailable)
    this.clearButton_.classList.toggle('shaka-hidden', unavailable || !hasPoint)

    if (this.hadPoint_ && !hasPoint) {
      scheduleOverflowMenuScrollClamp(this.parent)
    }
    this.hadPoint_ = hasPoint
  }
}
