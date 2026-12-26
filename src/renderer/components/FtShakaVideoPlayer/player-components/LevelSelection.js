import shaka from 'shaka-player'
import { watch } from 'vue'

import { drawMappedIcon } from './mappedIcon'
import { addSliderMenu, choosePreset, fillSlider, snapToStep } from './sliderMenu'

/**
 * A settings submenu that picks a level, such as zoom or volume boost, with a
 * slider or one of a few presets, like Shaka's playback speed menu. Its entry
 * is highlighted while a level other than the default is selected.
 */
export class LevelSelection extends shaka.ui.SettingsMenu {
  /**
   * @param {{
   *   value: import('vue').ComputedRef<number>,
   *   updateValue: (value: number) => void,
   *   levels: readonly number[],
   *   step: number,
   *   defaultLevel: number,
   *   formatLevel: (value: number) => string,
   *   getLabel: () => string,
   *   icon?: string | { path: string, viewBox: string },
   *   mappedIcon?: string,
   *   className: string
   * }} options
   * @param {HTMLElement} parent
   * @param {shaka.ui.Controls} controls
   */
  constructor(options, parent, controls) {
    const { value, updateValue, levels, step, icon, mappedIcon, className } = options
    super(parent, controls, icon)

    /** @private */
    this.options_ = options

    /** @private Follows the selected icon pack */
    this.stopIconWatch_ = mappedIcon && drawMappedIcon(this.icon.getSvgElement(), () => mappedIcon)

    this.button.classList.add(`${className}-button`, 'shaka-tooltip-status')
    this.menu.classList.add(`${className}-menu`)

    /** @private */
    this.range_ = { min: levels[0], max: levels.at(-1), step }

    /** @private */
    this.sliderMenu_ = addSliderMenu(this, {
      step,
      presets: levels,
      onStep: delta => updateValue(snapToStep(value.value + delta, this.range_)),
      onPreset: updateValue,
      enableWheel: true,
    })
    const { slider } = this.sliderMenu_

    // Levels are only kept for the session, so they apply while the slider moves.
    // Releasing the mouse can move the slider once more and only ends the change.
    // The wheel can leave a level past the largest one as it is, which would clamp it.
    slider.onChange = slider.onChangeEnd = () => {
      if (slider.getValue() !== value.value) updateValue(snapToStep(slider.getValue(), this.range_))
    }

    /** @private */
    this.stopValueWatch_ = watch(value, () => {
      this.updateState_()
    })

    this.updateLocalizedStrings()
  }

  release() {
    this.stopValueWatch_()
    this.stopIconWatch_?.()
    this.sliderMenu_.slider.release()
    super.release()
  }

  /** @override */
  updateLocalizedStrings() {
    const label = this.options_.getLabel()

    this.button.ariaLabel = label
    this.nameSpan.textContent = label
    this.backSpan.textContent = label
    this.backButton.ariaLabel = this.localization.resolve('BACK')
    this.sliderMenu_.slider.bar.ariaLabel = label

    for (const button of this.sliderMenu_.presetButtons) {
      button.textContent = this.options_.formatLevel(Number(button.dataset.value))
    }

    this.updateState_()
  }

  /** @private */
  updateState_() {
    const { value: { value: currentLevel }, formatLevel, defaultLevel } = this.options_
    const { value: valueLabel, slider, decreaseButton, increaseButton, presetButtons } = this.sliderMenu_
    const { min, max } = this.range_
    const status = formatLevel(currentLevel)

    // A pinch can zoom past the largest level, which the slider then reaches to show it
    slider.setRange(Math.min(min, currentLevel), Math.max(max, currentLevel))
    slider.setValue(currentLevel)
    fillSlider(slider, this.controls)
    valueLabel.textContent = status
    decreaseButton.disabled = currentLevel <= min
    increaseButton.disabled = currentLevel >= max
    choosePreset(presetButtons, currentLevel)

    this.currentSelection.textContent = status
    this.button.setAttribute('shaka-status', status)
    this.button.classList.toggle('ft-active', currentLevel !== defaultLevel)
  }
}
