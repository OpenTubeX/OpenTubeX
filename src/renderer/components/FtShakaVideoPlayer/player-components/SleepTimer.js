import shaka from 'shaka-player'
import { watch } from 'vue'

import i18n from '../../../i18n/index'
import { PlayerIcons } from '../../../../constants'
import { formatDurationAsTimestamp } from '../../../helpers/utils'
import {
  MAX_SLEEP_TIMER_MINUTES,
  MIN_SLEEP_TIMER_MINUTES,
  SLEEP_TIMER_PRESET_MINUTES,
  SLEEP_TIMER_STEP_MINUTES,
} from '../opentubex/useSleepTimer'
import { createCheckmarkIcon, scheduleOverflowMenuScrollClamp } from './overflowMenu'
import { addSliderMenu, choosePreset, fillSlider, snapToStep } from './sliderMenu'

const RANGE = { min: MIN_SLEEP_TIMER_MINUTES, max: MAX_SLEEP_TIMER_MINUTES, step: SLEEP_TIMER_STEP_MINUTES }

export class SleepTimer extends shaka.ui.SettingsMenu {
  /**
   * @param {ReturnType<typeof import('../opentubex/useSleepTimer').useSleepTimer>} timer
   * @param {boolean} canEndCurrentVideo
   * @param {import('vue').Ref<number | null>} chapterEndSeconds
   * @param {HTMLElement} parent
   * @param {shaka.ui.Controls} controls
   */
  constructor(timer, canEndCurrentVideo, chapterEndSeconds, parent, controls) {
    super(parent, controls, PlayerIcons.TIMER_FILLED)

    this.button.classList.add('sleep-timer-button', 'shaka-tooltip-status')
    this.menu.classList.add('sleep-timer-menu')

    /** @private */
    this.timer_ = timer
    /** @private */
    this.chapterEndSeconds_ = chapterEndSeconds
    /** @private */
    this.checkmarkIcon_ = createCheckmarkIcon()

    /** @private */
    this.sliderMenu_ = addSliderMenu(this, {
      step: SLEEP_TIMER_STEP_MINUTES,
      presets: SLEEP_TIMER_PRESET_MINUTES,
      onStep: delta => this.startDuration_(snapToStep(this.getSliderMinutes_() + delta, RANGE)),
      onPreset: minutes => this.startDuration_(minutes),
    })
    const { slider } = this.sliderMenu_

    // Setting a duration starts the timer, so the slider only sets it once the drag ends, like the caption size slider
    slider.setRange(MIN_SLEEP_TIMER_MINUTES, MAX_SLEEP_TIMER_MINUTES)
    // A drag takes over from a wheel duration that hasn't started yet, and starts its own when it ends
    slider.onChangeStart = () => {
      window.clearTimeout(this.wheelCommit_)
      this.wheelCommit_ = null
    }
    slider.onChange = () => this.showSliderMinutes_(snapToStep(slider.getValue(), RANGE))
    slider.onChangeEnd = () => this.applySlider_()
    // The arrow keys change the range natively, which only ends with a change event
    this.eventManager.listen(slider.bar, 'change', () => this.applySlider_())
    /**
     * The wheel has no end, so it starts its duration once the wheel rests. Unlike Shaka's
     * `changeTo`, another timer action can cancel that before it starts a stale duration.
     * @private
     * @type {number | null}
     */
    this.wheelCommit_ = null
    this.eventManager.listen(slider.container, 'wheel', (event) => {
      if (event.ctrlKey || event.metaKey) return
      event.preventDefault()
      const delta = event.deltaY > 0 ? -SLEEP_TIMER_STEP_MINUTES : SLEEP_TIMER_STEP_MINUTES
      const minutes = snapToStep(slider.getValue() + delta, RANGE)
      slider.setValue(minutes)
      this.showSliderMinutes_(minutes)
      window.clearTimeout(this.wheelCommit_)
      this.wheelCommit_ = window.setTimeout(() => {
        this.wheelCommit_ = null
        this.applySlider_()
      }, 500)
    })

    /** @private */
    this.endOfVideoButton_ = this.createOption_(() => i18n.global.t('Video.Player.Sleep Timer.End of video'), timer.startEndOfVideo)
    this.endOfVideoButton_.classList.toggle('shaka-hidden', !canEndCurrentVideo)

    /** @private */
    this.endOfChapterButton_ = this.createOption_(() => i18n.global.t('Video.Player.Sleep Timer.End of current chapter'), () => {
      if (this.chapterEndSeconds_.value !== null) {
        timer.startEndOfChapter(this.chapterEndSeconds_.value)
      }
    })

    /** @private */
    this.cancelButton_ = this.createOption_(() => i18n.global.t('Video.Player.Sleep Timer.Cancel timer'), timer.cancel)
    this.cancelButton_.role = 'menuitem'
    this.cancelButton_.classList.add('sleep-timer-cancel')

    /** @private */
    this.stopTimerWatch_ = watch(
      [timer.mode, timer.durationMinutes, timer.remainingMs, chapterEndSeconds],
      () => this.updateState_()
    )
    // Not on every second the timer counts down, which would move the slider while it is dragged
    /** @private */
    this.stopSliderWatch_ = watch([timer.mode, timer.durationMinutes], () => this.updateSlider_())

    this.updateLocalizedStrings()
  }

  release() {
    window.clearTimeout(this.wheelCommit_)
    this.stopTimerWatch_()
    this.stopSliderWatch_()
    this.sliderMenu_.slider.release()
    super.release()
  }

  /**
   * @param {number} minutes
   * @private
   */
  startDuration_(minutes) {
    this.cancelWheelCommit_()
    this.timer_.startDuration(minutes)
  }

  /**
   * Drops a wheel duration that hasn't started yet. The slider then shows the timer's own
   * duration again, which another action may not change.
   * @private
   */
  cancelWheelCommit_() {
    if (this.wheelCommit_ === null) return
    window.clearTimeout(this.wheelCommit_)
    this.wheelCommit_ = null
    this.updateSlider_()
  }

  /**
   * Starts the slider's duration, unless the timer already runs for it. A drag ends with both
   * `onChangeEnd` and a change event, and clicking the thumb shouldn't restart the timer.
   * @private
   */
  applySlider_() {
    const minutes = snapToStep(this.sliderMenu_.slider.getValue(), RANGE)
    if (minutes === this.getSliderMinutes_() && this.timer_.mode.value === 'duration') {
      this.updateSlider_()
    } else {
      this.startDuration_(minutes)
    }
  }

  /**
   * Where the slider shows the duration of the running timer, or its start without one.
   * @returns {number}
   * @private
   */
  getSliderMinutes_() {
    const { durationMinutes, mode } = this.timer_
    return mode.value === 'duration' ? durationMinutes.value : MIN_SLEEP_TIMER_MINUTES
  }

  /**
   * Shows a duration above the slider, while it is dragged or set.
   * @param {number} minutes
   * @private
   */
  showSliderMinutes_(minutes) {
    const label = i18n.global.t('Video.Player.Sleep Timer.Minutes', { minutes })
    this.sliderMenu_.value.textContent = label
    this.sliderMenu_.slider.bar.ariaValueText = label
    fillSlider(this.sliderMenu_.slider, this.controls, minutes)
  }

  /** @private */
  updateSlider_() {
    // Another action changed the timer, so a pending wheel duration is stale
    window.clearTimeout(this.wheelCommit_)
    this.wheelCommit_ = null
    const { durationMinutes, mode } = this.timer_
    const minutes = this.getSliderMinutes_()
    const { slider, decreaseButton, increaseButton, presetButtons } = this.sliderMenu_
    slider.setValue(minutes)
    this.showSliderMinutes_(minutes)
    // Without a timer, the slider starts at the shortest duration, which − starts too
    decreaseButton.disabled = mode.value === 'duration' && minutes <= MIN_SLEEP_TIMER_MINUTES
    increaseButton.disabled = minutes >= MAX_SLEEP_TIMER_MINUTES
    choosePreset(presetButtons, mode.value === 'duration' ? durationMinutes.value : Number.NaN)
  }

  /**
   * @param {() => string} getLabel
   * @param {() => void} onClick
   * @returns {HTMLButtonElement}
   * @private
   */
  createOption_(getLabel, onClick) {
    const button = document.createElement('button')
    button.role = 'menuitemradio'
    const label = document.createElement('span')
    button.appendChild(label)
    this.menu.appendChild(button)

    button.getSleepTimerLabel = getLabel
    this.eventManager.listen(button, 'click', () => {
      this.cancelWheelCommit_()
      onClick()
    })
    return button
  }

  /** @override */
  updateLocalizedStrings() {
    const label = i18n.global.t('Video.Player.Sleep Timer.Sleep Timer')
    this.button.ariaLabel = label
    this.nameSpan.textContent = label
    this.backSpan.textContent = label
    this.backButton.ariaLabel = this.localization.resolve('BACK')
    this.sliderMenu_.slider.bar.ariaLabel = label

    // The presets are short, so that more of them fit on a row
    const format = new Intl.NumberFormat(i18n.global.locale.value, { style: 'unit', unit: 'minute', unitDisplay: 'short' })
    for (const button of this.sliderMenu_.presetButtons) {
      button.textContent = format.format(Number(button.dataset.value))
    }

    for (const button of [this.endOfVideoButton_, this.endOfChapterButton_, this.cancelButton_]) {
      button.querySelector('span').textContent = button.getSleepTimerLabel()
    }

    this.updateSlider_()
    this.updateState_()
  }

  /** @private */
  updateState_() {
    const { mode, remainingMs } = this.timer_
    let selectedButton = null
    let status = i18n.global.t('Video.Player.Sleep Timer.Off')

    if (mode.value === 'duration') {
      status = i18n.global.t('Video.Player.Sleep Timer.Remaining', {
        time: formatDurationAsTimestamp(Math.ceil(remainingMs.value / 1000)),
      })
    } else if (mode.value === 'end-of-video') {
      selectedButton = this.endOfVideoButton_
      status = i18n.global.t('Video.Player.Sleep Timer.End of video')
    } else if (mode.value === 'end-of-chapter') {
      selectedButton = this.endOfChapterButton_
      status = i18n.global.t('Video.Player.Sleep Timer.End of current chapter')
    }

    const wasChapterAvailable = !this.endOfChapterButton_.classList.contains('shaka-hidden')
    const chapterAvailable = this.chapterEndSeconds_.value !== null || mode.value === 'end-of-chapter'
    this.endOfChapterButton_.classList.toggle('shaka-hidden', !chapterAvailable)
    if (wasChapterAvailable && !chapterAvailable) {
      const visibleButtons = [...this.menu.children].filter(button =>
        button instanceof HTMLButtonElement && !button.classList.contains('shaka-hidden'))
      scheduleOverflowMenuScrollClamp(this.parent, visibleButtons.at(-1) ?? null)
    }

    for (const button of [this.endOfVideoButton_, this.endOfChapterButton_]) {
      const isSelected = button === selectedButton
      const label = button.querySelector('span')
      label.classList.toggle('shaka-chosen-item', isSelected)
      button.ariaChecked = String(isSelected)

      if (isSelected) {
        button.appendChild(this.checkmarkIcon_)
      }
    }

    if (selectedButton === null) {
      this.checkmarkIcon_.remove()
    }

    this.cancelButton_.classList.toggle('shaka-hidden', mode.value === null)
    // A running timer highlights the entry in the overflow menu. This isn't a
    // toggle button, so it can't use `aria-pressed` for it.
    this.button.classList.toggle('ft-active', mode.value !== null)
    this.currentSelection.textContent = status
    this.button.setAttribute('shaka-status', status)
  }
}
