import shaka from 'shaka-player'

import { formatDurationAsTimestamp } from '../../../helpers/utils'

export class FtPlaybackAdjustedTime extends shaka.ui.Element {
  /**
   * @param {import('vue').Ref<boolean>} enabled
   * @param {EventTarget} events
   * @param {HTMLElement} parent
   * @param {shaka.ui.Controls} controls
   */
  constructor(enabled, events, parent, controls) {
    super(parent, controls)

    /** @private */
    this.enabled_ = enabled

    /** @private */
    this.timeElement_ = document.createElement('span')
    this.timeElement_.classList.add('ft-playback-adjusted-time', 'shaka-current-time')
    this.timeElement_.setAttribute('aria-hidden', 'true')
    this.parent.appendChild(this.timeElement_)

    /** @private */
    this.showProgress_ = !controls.getConfig().showRemainingTimeInPresentationTime

    this.eventManager.listen(this.controls, 'timeandseekrangeupdated', () => this.update_())
    this.eventManager.listen(this.video, 'ratechange', () => this.update_())
    this.eventManager.listen(events, 'timeDisplaySettingsChanged', () => this.update_())
    this.eventManager.listen(events, 'timeDisplayToggled', () => {
      this.showProgress_ = !this.showProgress_
      this.update_()
    })

    this.update_()
  }

  /** @private */
  update_() {
    const { start, end } = this.player.seekRange()
    const playbackRate = this.player.getPlaybackRate()
    const shown = this.enabled_.value && !this.player.isDynamic() && Number.isFinite(end) && end > start &&
      playbackRate > 0 && Math.abs(playbackRate - 1) >= 0.01

    let text = ''
    if (shown) {
      const currentTime = Math.min(Math.max(this.video.currentTime, start), end)
      const position = formatDurationAsTimestamp(Math.floor((this.showProgress_ ? currentTime - start : end - currentTime) / playbackRate))
      const duration = formatDurationAsTimestamp(Math.floor((end - start) / playbackRate))
      text = `(${this.showProgress_ ? '' : '-'}${position} / ${duration})`
    }

    if (this.timeElement_.textContent !== text) {
      this.timeElement_.textContent = text
    }
    this.timeElement_.classList.toggle('shaka-hidden', !shown)
  }
}
