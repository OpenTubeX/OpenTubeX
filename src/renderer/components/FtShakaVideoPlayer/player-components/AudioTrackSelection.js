import shaka from 'shaka-player'

import i18n from '../../../i18n/index'
import { deduplicateAudioTracks } from '../../../helpers/player/utils'
import { PlayerIcons } from '../../../../constants'

export class AudioTrackSelection extends shaka.ui.SettingsMenu {
  /**
   * @param {{ webAudioTracks: { label: string, language: string | null }[], pendingWebAudioLabel: string | null }} props
   *   the player's props, for the tracks that the source lacks
   * @param {EventTarget} events
   * @param {!HTMLElement} parent
   * @param {!shaka.ui.Controls} controls
   * @param {(track: { label: string | null, language: string }) => void} onPicked
   */
  constructor(props, events, parent, controls, onPicked) {
    super(parent, controls, PlayerIcons.RECORD_VOICE_OVER_FILLED)

    this.button.classList.add('audio-track-button', 'shaka-tooltip-status')
    this.menu.classList.add('audio-tracks')

    /** @type {SVGElement} */
    const checkmarkIcon = new shaka.ui.Icon(null, PlayerIcons.DONE_FILLED).getSvgElement()
    checkmarkIcon.classList.add('shaka-chosen-item')
    checkmarkIcon.ariaHidden = 'true'

    /** @private */
    this._checkmarkIcon = checkmarkIcon

    /** @private */
    this.props_ = props

    /** @private */
    this.onPicked_ = onPicked

    /** @private */
    this.audioTrackCount_ = 0

    /**
     * The tracks the menu shows, so events that leave them unchanged keep it.
     * @private
     */
    this.renderedTracks_ = null

    this.eventManager.listen(this.player, 'loading', () => {
      this.updateAudioTracks_()
    })

    this.eventManager.listen(this.player, 'trackschanged', () => {
      this.updateAudioTracks_()
    })

    this.eventManager.listen(this.player, 'variantchanged', () => {
      this.updateAudioTracks_()
    })

    this.eventManager.listen(this.player, 'adaptation', () => {
      this.updateAudioTracks_()
    })

    this.eventManager.listen(events, 'webAudioTracksChanged', () => {
      this.updateAudioTracks_()
    })

    this.updateLocalizedStrings()

    this.updateAudioTracks_()
  }

  /** @override */
  checkAvailability() {
    this.updateVisibility_()
  }

  /**
   * @private
   */
  updateAudioTracks_() {
    const sourceTracks = [...deduplicateAudioTracks(this.player.getAudioTracks()).values()]
    const webTracks = sourceTracks.length > 0 ? this.props_.webAudioTracks : []
    const pendingLabel = webTracks.length > 0 ? this.props_.pendingWebAudioLabel : null
    // A track that loads its source is shown as the chosen one
    const tracks = [
      ...sourceTracks.map(track => ({ ...track, active: track.active && pendingLabel === null })),
      ...webTracks.map(track => ({ ...track, active: track.label === pendingLabel, isWebTrack: true })),
    ]

    // Adaptation and variant changes fire throughout playback. Rebuilding an
    // unchanged list would cancel a scrollbar drag and reset the menu.
    const renderedTracks = JSON.stringify(tracks)
    if (renderedTracks === this.renderedTracks_) return
    this.renderedTracks_ = renderedTracks

    const menu = this.menu

    const backButton = menu.querySelector('.shaka-back-to-overflow-button')
    const hadFocus = menu.contains(document.activeElement)

    while (menu.firstChild) {
      menu.removeChild(menu.firstChild)
    }

    menu.appendChild(backButton)

    let count = 0
    let languageDisplayNames

    for (const track of tracks) {
      const button = document.createElement('button')
      button.role = 'menuitemradio'
      button.addEventListener('click', () => {
        this.onAudioTrackSelected_(track)
      })

      const span = document.createElement('span')
      button.appendChild(span)

      if (track.label) {
        span.textContent = track.label
      } else if (webTracks.length > 0) {
        // YouTube names the only track of a video once there is another version of it
        span.textContent = 'Original'
      } else {
        languageDisplayNames ??= new Intl.DisplayNames('en', { type: 'language', languageDisplay: 'standard' })
        span.textContent = languageDisplayNames.of(track.language)
      }

      if (track.active) {
        button.appendChild(this._checkmarkIcon)

        span.classList.add('shaka-chosen-item')
        button.ariaChecked = 'true'
        this.currentSelection.textContent = span.textContent
      } else {
        button.ariaChecked = 'false'
      }

      menu.appendChild(button)
      count++
    }

    // Removing the entries dropped the focus out of the menu
    if (hadFocus) (menu.querySelector('[aria-checked="true"]') ?? backButton).focus()

    this.button.setAttribute('shaka-status', this.currentSelection.textContent)
    this.audioTrackCount_ = count
    this.updateVisibility_()
  }

  /** @private */
  updateVisibility_() {
    this.button.classList.toggle('shaka-hidden', this.audioTrackCount_ <= 1 || this.isSubMenuOpened)
  }

  /**
   * @param {shaka.extern.AudioTrack & { isWebTrack?: boolean }} track
   * @private
   */
  onAudioTrackSelected_(track) {
    if (track.isWebTrack) {
      this.onPicked_(track)
      return
    }

    track.codecs = null

    this.player.selectAudioTrack(track)

    const config = {
      preferSpatialAudio: track.spatialAudio
    }

    if (track.language !== 'und') {
      config.preferredAudioLanguage = track.language
    }

    if (track.label) {
      config.preferredAudioLabel = track.label
    }

    if (track.channelsCount) {
      config.preferredAudioChannelCount = track.channelsCount
    }

    this.player.configure(config)
    this.onPicked_(track)
  }

  /** @override */
  updateLocalizedStrings() {
    this.backButton.ariaLabel = this.localization.resolve('BACK')

    const audioTracksText = i18n.global.t('Video.Player.Audio Tracks')

    this.button.ariaLabel = audioTracksText
    this.nameSpan.textContent = audioTracksText
    this.backSpan.textContent = audioTracksText
  }
}
