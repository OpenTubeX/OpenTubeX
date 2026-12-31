/**
 * What a format switch restores once the new source has loaded.
 * @typedef {object} FormatSwitchState
 * @property {'dash' | 'audio' | 'legacy'} oldFormat
 * @property {boolean} wasPaused
 * @property {boolean} awaitingAutoplay
 * @property {number | null} playbackPosition
 * @property {boolean} useAutoQuality
 * @property {number | undefined} audioBandwidth
 * @property {string | undefined} label
 * @property {string | undefined} language
 * @property {number | undefined} previousQuality for the legacy formats, `undefined` for the preferred one
 * @property {number | null | undefined} dashQuality `null` when nobody saw the video, so it played a lower quality than preferred
 * @property {number} dashQualityLimit
 */

/**
 * State of the current playback that several of the player's features read and
 * change. Nothing renders from it, so it is a plain object. State that the
 * template or a watcher needs belongs in a ref instead.
 */
export function createPlaybackState() {
  return {
    /** The position the last time the media element had media. */
    lastMediaPosition: 0,
    /**
     * Where the latest source started loading, `undefined` before the first load.
     * @type {number | null | undefined}
     */
    sourceStartTime: undefined,

    /**
     * The end that the viewer sought to while paused.
     * @type {number | null}
     */
    endSeekTarget: null,
    /**
     * A seek from before the media could apply it.
     * @type {number | null}
     */
    pendingMetadataSeek: null,
    /**
     * Whether the next seek applies a start position. Chromium can report the
     * first frame before the seeking event of a start position requested at
     * loadedmetadata, so that seek is marked instead.
     */
    startPositionSeekPending: false,
    /** How far repeated seeks went together, which their popup shows. */
    accumulatedSeekSeconds: 0,
    /** The playback position where the accumulated seek started. */
    accumulatedSeekOrigin: 0,
    /**
     * The pointer that drags the seek bar.
     * @type {number | null}
     */
    seekBarPointerId: null,
    resumeAutoplayAfterSeek: false,

    initialAutoplayCanceled: false,
    /** Whether the video is meant to play although the media element failed, which also pauses it. */
    playingAtMediaError: false,
    /**
     * When the viewer paused playback, consumed by the next play.
     * @type {number | null}
     */
    rewindOnResumePausedAt: null,
    /** Pausing to save a screenshot or write a note resumes where it paused. */
    actionPausePending: false,
    /**
     * Set by a pending pause, such as when the headphones disconnect, so that
     * screenshots, notes and reloads don't resume until playback starts again.
     */
    automaticResumeCanceled: false,
    mediaSessionStopped: false,
    /**
     * Set while a play the viewer requested for this hidden tab, such as from
     * its tab icon, is starting, so it may play without a mini player.
     */
    backgroundPlayRequested: false,

    /**
     * A newer source update can supersede a format switch after it has paused
     * and unloaded the media element. Keep the user's state from before the
     * first switch so the latest generation does not mistake that pause for
     * user intent or restart from the beginning.
     * @type {FormatSwitchState | null}
     */
    pendingFormatSwitchState: null,
    /**
     * Loading a new legacy source pauses the media element, and its autoplay
     * attribute then starts it again. Keep the state from before the first
     * pending selection during playback, as a newer one finds the element paused.
     * @type {{ wasPaused: boolean, autoplay: boolean, autoplayDisabled?: boolean, trackPlayback: () => void } | null}
     */
    selectionPlaybackState: null,
  }
}

/** @typedef {ReturnType<typeof createPlaybackState>} PlaybackState */
