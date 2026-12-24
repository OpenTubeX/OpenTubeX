import shaka from 'shaka-player'
import { setPressed } from '../../../helpers/player/toggleState'
import { NORMAL_PLAYBACK_RATE } from './usePlaybackRate'

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'
const PLAY_MORPH_PATH = 'M8 6 11.5 8.1 11.5 15.9 8 18ZM11.5 8.1 18 12 18 12 11.5 15.9Z'

/**
 * @param {Element} button
 * @param {string} iconPath
 */
function createPlayPauseMorphIcon(button, iconPath) {
  const icon = document.createElementNS(SVG_NAMESPACE, 'svg')
  icon.classList.add('shaka-ui-icon', 'ft-play-pause-morph-icon')
  icon.setAttribute('viewBox', '0 0 24 24')
  icon.setAttribute('aria-hidden', 'true')

  const path = document.createElementNS(SVG_NAMESPACE, 'path')
  path.setAttribute('d', iconPath)
  icon.appendChild(path)
  button.appendChild(icon)
}

/**
 * Keeps the icons and labels of the play, mute, Picture-in-Picture and playback rate controls in sync with playback.
 * @param {import('./playerContext').PlayerContext & {
 *   getCurrentPlaybackRate: () => number | null,
 * }} options
 */
export function useControlStateIcons({ container, video, playbackEnded, getPlayer, getCurrentPlaybackRate }) {
  function syncPlayPauseControlIcons() {
    const video_ = video.value
    if (!video_) return

    // Shaka can reach its seek-range end before the media element is ended.
    const nextState = (playbackEnded.value || video_.ended || getPlayer()?.isEnded()) && video_.duration ? 'replay' : video_.paused ? 'play' : 'pause'

    window.requestAnimationFrame(() => {
      container.value?.querySelectorAll('.shaka-play-button').forEach((button) => {
        if (!button.querySelector('.ft-play-pause-morph-icon')) {
          createPlayPauseMorphIcon(button, PLAY_MORPH_PATH)
        }

        if (nextState === 'replay') {
          button.querySelector(
            ':scope > .shaka-ui-icon:not(.ft-play-pause-morph-icon) > path'
          )?.setAttribute('d', shaka.ui.Enums.MaterialDesignSVGIcons.REPLAY)
        }

        button.setAttribute('data-ft-play-pause-state', nextState)
      })
    })
  }

  /**
   * @param {boolean} muted
   */
  function syncMuteControlIcons(muted) {
    window.requestAnimationFrame(() => {
      container.value?.querySelectorAll('.shaka-mute-button').forEach((button) => {
        button.querySelector(':scope > .shaka-ui-icon > path')?.setAttribute(
          'd',
          shaka.ui.Enums.MaterialDesignSVGIcons.MUTE
        )

        if (!button.querySelector('.ft-mute-toggle-slash')) {
          const slash = document.createElement('span')
          slash.classList.add('ft-mute-toggle-slash')
          slash.ariaHidden = 'true'
          button.appendChild(slash)
        }

        button.setAttribute('data-ft-muted', String(muted))
      })
    })
  }

  /**
   * shaka-player's picture in picture button only tells its state through its
   * label, so the overflow menu can't highlight it while it is active.
   *
   * @param {boolean} active
   */
  function syncPipToggleState(active) {
    window.requestAnimationFrame(() => {
      container.value?.querySelectorAll('.shaka-pip-button').forEach((button) => {
        setPressed(button, active)
      })
    })
  }

  /**
   * shaka-player's playback rate entry only tells its rate through its label,
   * so the overflow menu highlights it whenever playback isn't at normal speed.
   */
  function syncPlaybackRateToggleState() {
    const rate = getCurrentPlaybackRate()
    const active = rate !== null && Math.abs(rate - NORMAL_PLAYBACK_RATE) >= 0.01
    container.value?.querySelectorAll('.shaka-playbackrate-button').forEach((button) => {
      button.classList.toggle('ft-active', active)
    })
  }

  return { syncPlayPauseControlIcons, syncMuteControlIcons, syncPipToggleState, syncPlaybackRateToggleState }
}

/** @typedef {ReturnType<typeof useControlStateIcons>} ControlStateIcons */
