import {
  autoSaveChannelPreference,
  getSavedChannelPreference,
  saveChannelPreferenceWithToast,
} from '../../helpers/channel-preferences'
import { getAutoQualityFallback, playbackEngineSupportsAutoQuality } from '../../helpers/player/autoQuality'
import { getLocalVideoCategory } from '../../helpers/api/local'
import { isMusicCategory } from '../../helpers/liveMusic'

/** Applies and saves the channel's playback settings: rate, quality, audio track, volume, volume boost, subtitles and SponsorBlock. */
export const channelPreferencesComputed = {
  sponsorBlockChannelWhitelist: function () {
    const whitelist = this.$store.getters.getSponsorBlockChannelWhitelist
    return Array.isArray(whitelist) ? whitelist : []
  },
  isSponsorBlockChannelWhitelisted: function () {
    return Boolean(this.channelId) && this.sponsorBlockChannelWhitelist.includes(this.channelId)
  },
  sponsorBlockAutoSkipDisabled: function () {
    return this.sponsorBlockAutoSkipTemporarilyDisabled || this.isSponsorBlockChannelWhitelisted
  },
}

export const channelPreferencesMethods = {
  /**
   * Called by manual actions, which check the settings in the UI
   * @param {import('../../helpers/channel-preferences').ChannelPreferenceType} type
   */
  saveChannelPreferenceManually(type) {
    const value = {
      playbackSpeed: this.currentPlaybackRate,
      videoQuality: this.normalizeVideoQuality(this.currentVideoQuality),
      audioTrack: this.currentAudioTrack,
      subtitlesState: this.currentSubtitlesState,
      volume: this.currentVolume,
      volumeBoost: this.currentVolumeBoost
    }[type]
    // Without a quality to save
    if (value === '') {
      return
    }

    saveChannelPreferenceWithToast(this.$store, this.channelId, type, value, this.t)
  },

  handleSponsorBlockAutoSkipToggle: function(enabled) {
    this.sponsorBlockAutoSkipTemporarilyDisabled = !enabled
  },

  handleSponsorBlockChannelWhitelistToggle: function(whitelisted) {
    if (!this.channelId) {
      return
    }

    const whitelist = new Set(this.sponsorBlockChannelWhitelist)
    if (whitelisted) {
      whitelist.add(this.channelId)
    } else {
      whitelist.delete(this.channelId)
    }

    this.$store.dispatch('updateSponsorBlockChannelWhitelist', [...whitelist])
  },

  /**
   * @param {string} newQuality
   */
  updateVideoQuality(newQuality) {
    this.currentVideoQuality = this.normalizeVideoQuality(newQuality)
  },

  /**
   * Saves a setting the user changed for the video's channel, when that setting saves automatically.
   * @param {import('../../helpers/channel-preferences').ChannelPreferenceType} type
   * @param {unknown} value
   */
  handleChannelPreferenceUserSet(type, value) {
    autoSaveChannelPreference(this.$store, this.channelId, type, value)
  },

  /**
   * @param {string} newQuality
   */
  handleVideoQualityUserSet(newQuality) {
    const quality = this.normalizeVideoQuality(newQuality)
    if (quality.length > 0) {
      this.handleChannelPreferenceUserSet('videoQuality', quality)
    }
  },

  /**
   * @param {string | null} language the language to save for the playing track
   */
  handleAudioTrackUpdated(language) {
    this.currentAudioTrack = language
    this.audioTrackReported = true
  },

  /**
   * @param {import('../../helpers/player/defaultAudioTrack').PickedAudioTrack} track
   */
  handleAudioTrackUserSet(track) {
    if (this.webAudioTracks.some(({ label }) => label === track.label)) {
      this.playWebAudioTrack(track)
    } else {
      this.pendingWebAudioTrack = null
      this.pickedAudioTracks.set(this.videoId, track)
      this.automaticAudioTracks.delete(this.videoId)
    }
    if (track.language !== null) {
      this.handleChannelPreferenceUserSet('audioTrack', track.language)
    }
  },

  /**
   * @param {boolean} enabled
   */
  handleSubtitlesStateUserSet(enabled) {
    this.currentSubtitlesState = enabled
    this.handleChannelPreferenceUserSet('subtitlesState', enabled)
  },

  /**
   * @param {boolean} enabled
   */
  updateSubtitlesState(enabled) {
    this.currentSubtitlesState = enabled
  },

  /**
   * @param {number} volume
   */
  handleVolumeUserSet(volume) {
    this.currentVolume = volume
    this.handleChannelPreferenceUserSet('volume', volume)
  },

  /**
   * @param {number} volume
   */
  updateVolume(volume) {
    this.currentVolume = volume
  },

  /**
   * @param {string | number | null | undefined} quality
   * @returns {string}
   */
  normalizeVideoQuality(quality) {
    const normalizedQuality = quality == null ? '' : String(quality)

    // Auto is broken with SABR, so fall back to a fixed quality there.
    // The player checks the streams it actually received as well, as yt-dlp
    // can fall back to the built-in extraction method.
    if (normalizedQuality === 'auto' && !playbackEngineSupportsAutoQuality(this.videoPlaybackEngine, this.$store.getters.getBuiltInStreams)) {
      return getAutoQualityFallback()
    }

    return normalizedQuality
  },

  getDefaultVideoQuality() {
    return this.normalizeVideoQuality(this.$store.getters.getDefaultQuality)
  },

  initializePlaybackRate() {
    if (this.musicMode) {
      this.currentPlaybackRate = 1
      return
    }

    if (this.playerHandoffState?.playbackRate !== undefined) {
      this.currentPlaybackRate = this.playerHandoffState.playbackRate
      return
    }

    if (this.isMusicVideo) {
      this.currentPlaybackRate = 1
      return
    }

    this.currentPlaybackRate = this.getChannelPlaybackRate(this.channelId)
  },

  /**
   * @param {string | undefined} channelId
   */
  getChannelPlaybackRate(channelId) {
    const savedRate = getSavedChannelPreference(this.$store, channelId, 'playbackSpeed')
    return savedRate === undefined ? this.$store.getters.getDefaultPlayback : savedRate
  },

  /**
   * Whether the video is in the Music category. The streams can arrive before the metadata
   * with the category. If music would then start at another speed, this looks the category up,
   * as the speed would otherwise change during playback.
   * @param {import('youtubei.js').YT.VideoInfo} info
   * @param {string} videoId
   * @returns {Promise<boolean>}
   */
  async loadIsMusicGenre({ basic_info: { category, channel_id: channelId, is_live: isLive }, playability_status: playability }, videoId) {
    if (category) return category === 'Music'
    if (isLive || this.isMusicVideo || this.musicMode || this.playerHandoffState?.playbackRate !== undefined ||
      playability.status !== 'OK' || Number(this.getChannelPlaybackRate(channelId)) === 1) {
      return this.videoGenreIsMusic
    }
    return await isMusicCategory(videoId, getLocalVideoCategory)
  },

  initializeVideoQuality() {
    if (this.playerHandoffState?.videoQuality) {
      this.currentVideoQuality = this.playerHandoffState.videoQuality
      return
    }

    const savedQuality = getSavedChannelPreference(this.$store, this.channelId, 'videoQuality')
    // The player lowers it on metered and roaming networks, and raises it again when the network changes
    this.currentVideoQuality = savedQuality === undefined
      ? this.getDefaultVideoQuality()
      : this.normalizeVideoQuality(savedQuality)
  },
}
