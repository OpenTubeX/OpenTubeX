import shaka from 'shaka-player'
import { watch } from 'vue'

import { PlayerIcons, SPONSORBLOCK_ICON_VIEWBOX } from '../../../../constants'
import { addKeyboardShortcutToActionTitle } from '../../../helpers/utils'
import i18n from '../../../i18n/index'

export class SponsorBlockHighlightButton extends shaka.ui.Element {
  /**
   * @param {import('vue').Ref<{ visible: boolean, labelVisible: boolean, shortcutAvailable: boolean }>} state
   * @param {() => void} skipToHighlight
   * @param {HTMLElement} parent
   * @param {shaka.ui.Controls} controls
   */
  constructor(state, skipToHighlight, parent, controls) {
    super(parent, controls)

    /** @private */
    this.state_ = state

    /** @private */
    this.button_ = document.createElement('button')
    this.button_.classList.add('ft-shaka-highlight-button', 'shaka-tooltip')

    // eslint-disable-next-line no-new
    new shaka.ui.Icon(this.button_, {
      path: PlayerIcons.SPONSORBLOCK_HIGHLIGHT,
      viewBox: SPONSORBLOCK_ICON_VIEWBOX,
    })

    /** @private */
    this.nameSpan_ = document.createElement('span')
    this.nameSpan_.classList.add('ft-shaka-highlight-button-label')
    this.button_.appendChild(this.nameSpan_)
    this.parent.appendChild(this.button_)

    this.eventManager.listen(this.button_, 'click', () => skipToHighlight())
    /** @private */
    this.stopStateWatch_ = watch(state, () => this.updateLocalizedStrings())

    this.updateLocalizedStrings()
  }

  release() {
    this.stopStateWatch_()
    super.release()
  }

  /** @override */
  updateLocalizedStrings() {
    const { visible, labelVisible, shortcutAvailable } = this.state_.value
    const name = i18n.global.t('Video.Player.SponsorBlock.SkipToHighlight')

    this.nameSpan_.textContent = shortcutAvailable
      ? addKeyboardShortcutToActionTitle(name, i18n.global.t('Keys.enter'))
      : name
    this.button_.ariaLabel = name.replace(/\?$/, '')
    this.button_.classList.toggle('ft-shaka-highlight-button-collapsed', !labelVisible)
    this.button_.classList.toggle('shaka-hidden', !visible)
  }
}
