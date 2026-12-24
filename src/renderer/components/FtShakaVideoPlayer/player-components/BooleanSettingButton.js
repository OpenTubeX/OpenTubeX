import shaka from 'shaka-player'
import { h, render, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { currentIconPack } from '../../../icons/iconPackState'
import { resolveIconifyId } from '../../../icons/resolveIconifyId'
import { setPressed } from '../../../helpers/player/toggleState'
import { appendMenuSwitch } from './menuSwitch'

/**
 * Shared Shaka overflow-menu control for boolean Vue settings.
 */
export class BooleanSettingButton extends shaka.ui.Element {
  /**
   * @param {object} options
   * @param {import('vue').ComputedRef<boolean>} options.value
   * @param {(value: boolean) => void} options.updateValue
   * @param {EventTarget} options.events
   * @param {string} options.className
   * @param {string} [options.icon]
   * @param {string} [options.mappedIcon]
   * @param {string} [options.activeMappedIcon] replaces `mappedIcon` while the value is on
   * @param {() => string} options.getLabel
   * @param {HTMLElement} parent
   * @param {shaka.ui.Controls} controls
   */
  constructor({ value, updateValue, events, className, icon, mappedIcon, activeMappedIcon, getLabel }, parent, controls) {
    super(parent, controls)

    /** @private */
    this.value_ = value

    /** @private */
    this.updateValue_ = updateValue

    /** @private */
    this.getLabel_ = getLabel

    /** @private */
    this.button_ = document.createElement('button')
    this.button_.classList.add(className, 'shaka-no-propagation', 'shaka-tooltip')

    /** @private */
    this.icon_ = new shaka.ui.Icon(this.button_, icon)
    this.icon_.getSvgElement().setAttribute('aria-hidden', 'true')

    /** @private */
    this.stopIconWatch_ = mappedIcon && watch(() => [currentIconPack.value, value.value], () => {
      const svg = this.icon_.getSvgElement()
      svg.setAttribute('viewBox', '0 0 24 24')
      const iconName = activeMappedIcon && value.value ? activeMappedIcon : mappedIcon
      render(h(Icon, { icon: resolveIconifyId(iconName), width: 24, height: 24 }), svg)
    }, { immediate: true })

    const label = document.createElement('label')
    label.classList.add(
      'shaka-overflow-button-label',
      'shaka-overflow-menu-only',
      'shaka-simple-overflow-button-label-inline'
    )

    /** @private */
    this.nameSpan_ = document.createElement('span')
    label.appendChild(this.nameSpan_)

    /** @private */
    this.currentState_ = document.createElement('span')
    this.currentState_.classList.add('shaka-current-selection-span', 'ft-toggle-state')

    /** @private */
    this.currentStateValue_ = document.createElement('span')
    this.currentState_.appendChild(this.currentStateValue_)

    /** @private */
    this.currentStateSizer_ = document.createElement('span')
    this.currentStateSizer_.classList.add('ft-toggle-state-sizer')
    this.currentStateSizer_.ariaHidden = 'true'
    this.currentState_.appendChild(this.currentStateSizer_)
    label.appendChild(this.currentState_)

    this.button_.appendChild(label)

    /** @private */
    this.menuSwitch_ = appendMenuSwitch(this.button_)

    this.parent.appendChild(this.button_)

    this.eventManager.listen(this.button_, 'click', () => {
      this.updateValue_(!this.value_.value)
    })

    this.eventManager.listen(events, 'localeChanged', () => {
      this.updateLocalisedStrings_()
    })

    /** @private */
    this.stopValueWatch_ = watch(this.value_, () => {
      this.updateLocalisedStrings_()
    })

    this.updateLocalisedStrings_()
  }

  release() {
    this.stopValueWatch_()
    if (this.stopIconWatch_) {
      this.stopIconWatch_()
      render(null, this.icon_.getSvgElement())
    }
    this.menuSwitch_.release()
    super.release()
  }

  /** @private */
  updateLocalisedStrings_() {
    const label = this.getLabel_()
    const enabledLabel = this.localization.resolve('ON')
    const disabledLabel = this.localization.resolve('OFF')

    this.nameSpan_.textContent = label
    this.currentStateValue_.textContent = this.value_.value ? enabledLabel : disabledLabel
    this.currentStateSizer_.textContent = this.value_.value ? disabledLabel : enabledLabel
    this.button_.ariaLabel = label
    setPressed(this.button_, this.value_.value)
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
