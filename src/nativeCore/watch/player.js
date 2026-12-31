// @ts-check
// The Watch page's player as the shared code sees it. It has the methods and
// events of the WebView interface's player, passes commands to the native
// player, and repeats what that player reports.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useVolumeBoost } from '../../renderer/components/FtShakaVideoPlayer/opentubex/useVolumeBoost'
import { holdForPlaybackStartup } from '../../renderer/helpers/playbackStartup'
import { rememberPlaybackSpeed } from '../../renderer/helpers/player/rememberedPlaybackSpeed'
import store from '../../renderer/store/index'
import { ErrorCode } from '../stubs/shaka-player.js'
import { createPlayerState, toPlayerError } from './playerState.js'
import { useNativeSponsorBlock } from './sponsorBlock.js'
import { useVoiceOver } from './voiceOver.js'

/**
 * Reports the page's own handlers wait for, by their name in the bridge.
 * @type {Record<string, (emit: (event: string, ...args: any[]) => void, data: any) => void>}
 */
const EVENTS = {
  play: emit => emit('play'),
  playing: emit => emit('playing'),
  pause: emit => emit('pause'),
  /** The position jumps, whoever asked for it. A chat replay continues from there. */
  seeking: (emit, { position }) => emit('seeking', position),
  /** The viewer chose a position. */
  viewerSeek: (emit, { position }) => emit('viewer-seek', position),
  rate(emit, { value, userSet }) {
    emit('playback-rate-updated', value)
    if (userSet) emit('playback-rate-user-set', value)
  },
  rateAdjustable: (emit, { value }) => emit('playback-rate-controls-change', value),
  quality(emit, { value, userSet }) {
    emit('video-quality-updated', value)
    if (userSet) emit('video-quality-user-set', value)
  },
  /** `language` is null when the video has audio in one language only. A pick can still fail, so the track that plays is reported on its own. */
  audioTrack(emit, { language = null, label = null, userSet }) {
    if (userSet) emit('audio-track-user-set', { language, label })
    else emit('audio-track-updated', language)
  },
  subtitles(emit, { enabled, userSet }) {
    emit('subtitles-state-updated', enabled)
    if (userSet) emit('subtitles-state-user-set', enabled)
  },
  volume(emit, { value, userSet }) {
    emit('volume-updated', value)
    if (userSet) emit('volume-user-set', value)
  },
  loopedChapter: (emit, { index = null }) => emit('looped-chapter-change', index),
  /** YouTube asked for a new session, with `reloadPlaybackContext`, or withholds media until one is attested. */
  sabrReload: (emit, data) => emit('player-reload-requested', data),
  sabrAttestationFailed: (emit, data) => emit('sabr-attestation-failed', data),
  /** Twitch put an ad into the live stream. */
  twitchAd: emit => emit('twitch-ad'),
}

/** A seek within what has loaded leaves no other trace than that nothing buffers. */
const SEEK_SETTLE_MS = 400

let nextPlayerId = 1

/**
 * @typedef {object} PlayerHost
 * @property {(playerId: number, name: string, data?: Record<string, unknown>) => void} command
 * @property {() => Record<string, unknown>} getSource the streams and how to start them
 * @property {() => { outsideTab: boolean, pictureInPicture: boolean, muted: boolean }} getPresentation where the last player played
 * @property {(player: NativePlayer | null) => void} onPlayer
 * @property {string} tabId
 * @property {(methods: Record<string, any>, player: { report: import('./playerState.js').PlayerReport, props: Record<string, any>, command: (name: string, data?: Record<string, unknown>) => void, emit: (event: string, ...args: any[]) => void }) => void} [extend]
 *   adds what the page of other sites' media asks of its player
 */

/**
 * @typedef {object} NativePlayer
 * @property {number} id
 * @property {import('./playerState.js').PlayerState} state
 * @property {import('./sponsorBlock.js').NativeSponsorBlock} sponsorBlock
 * @property {ReturnType<typeof useVoiceOver>} voiceOver
 * @property {ReturnType<typeof useVolumeBoost>} boost
 * @property {(name: string, data: any, state?: Partial<import('./playerState.js').PlayerReport>) => void} handleEvent
 */

/** @param {PlayerHost} host */
export function createPlayerComponent({ command: send, getSource, getPresentation, onPlayer, tabId, extend }) {
  return {
    name: 'NativePlayer',
    props: [
      'videoId', 'videoIsMusic', 'channelId', 'format', 'playbackSourceKey', 'startTime', 'isLive', 'offline', 'published', 'externalUrl',
      'presented', 'openedInBackground', 'autoplayRequested', 'shortsPlayer', 'suppressAutoplay', 'resumePlayback', 'pauseForStreamRecovery',
      'handoffState', 'sponsorBlockAutoSkipDisabled', 'sponsorBlockChannelWhitelisted', 'sponsorBlockInfoOpen', 'shortsPhonePanels',
    ],
    emits: [
      'error', 'loaded', 'timeupdate', 'play', 'playing', 'pause', 'seeking', 'viewer-seek', 'ended', 'terminal-outro-started',
      'playback-rate-updated', 'playback-rate-user-set', 'playback-rate-controls-change', 'video-quality-updated',
      'video-quality-user-set', 'audio-track-updated', 'audio-track-user-set', 'subtitles-state-updated', 'subtitles-state-user-set',
      'volume-updated', 'volume-user-set', 'volume-boost-updated', 'looped-chapter-change', 'player-reload-requested', 'sabr-attestation-failed',
      'resume-playback-after-sabr-reload-done', 'sponsorblock-info-change', 'waiting', 'seeked', 'twitch-ad',
    ],
    /**
     * @param {Record<string, any>} props
     * @param {{ emit: (event: string, ...args: any[]) => void, expose: (methods: object) => void }} context
     */
    setup(props, { emit, expose }) {
      const id = nextPlayerId++
      const state = createPlayerState()
      const { report } = state
      // The next video plays on in the mini player or in Picture-in-Picture
      state.update(getPresentation())
      let destroyed = false
      let played = false
      let hasReported = false
      let recoverySourceSwitch = false
      /** @type {(() => void) | null} */
      let retryOnline = null
      let releasePlaybackStartup = () => {}

      /**
       * @param {string} name
       * @param {Record<string, unknown>} [data]
       */
      const command = (name, data) => { if (!destroyed) send(id, name, data) }

      // As in the WebView player: a replacement for a failed stream waits
      // paused until the viewer has read why, or resumes what played.
      const suppressInitialAutoplay = props.suppressAutoplay || props.pauseForStreamRecovery
      const autoplayInOpenedTab = computed(() => !props.openedInBackground || props.autoplayRequested ||
        store.getters.getAutoplayVideosOpenedInBackground)
      const autoplay = computed(() => {
        const allowed = props.presented && autoplayInOpenedTab.value
        return ((props.autoplayRequested || (!suppressInitialAutoplay && store.getters.getAutoplayVideos)) && (allowed || report.outsideTab)) ||
          (!suppressInitialAutoplay && props.shortsPlayer && allowed)
      })
      watch(() => props.presented, presented => {
        if (!presented || !props.openedInBackground || played || !report.paused || !autoplay.value) return
        command('play')
      })

      /** @param {number} position */
      function moveTo(position) {
        state.update({ position, hasPosition: true, ended: false })
        startSeek()
      }

      const sponsorBlock = useNativeSponsorBlock({
        props,
        emit,
        playerState: state,
        command(name, data = {}) {
          if (name === 'seek') moveTo(/** @type {number} */ (data.position))
          command(name, data)
        },
      })
      const voiceOver = useVoiceOver({ props, report })
      const boost = useVolumeBoost({ props, emit, mediaTabId: tabId, shortsNavigationSuspended: ref(false) })

      /** @param {{ startTime: number | null, autoplay: unknown, replacesSource: boolean }} start how the source takes over */
      function load(start) {
        state.restart(start.startTime ?? 0)
        // The app plays what does not say, and a page can lack one of the props that decide
        command('load', { ...getSource(), ...start, autoplay: Boolean(start.autoplay) })
      }

      onMounted(() => {
        releasePlaybackStartup = holdForPlaybackStartup(tabId)
        load({
          startTime: props.startTime,
          autoplay: autoplay.value || (props.resumePlayback && !props.pauseForStreamRecovery),
          replacesSource: false,
        })
      })

      // Another format or refreshed streams of the video that plays continue
      // where it is. A queued copy of the video starts it over instead.
      watch(() => [props.format, props.playbackSourceKey], ([, key], [, previousKey]) => {
        const startsOver = props.autoplayRequested && key !== previousKey && !recoverySourceSwitch
        recoverySourceSwitch = false
        const continues = report.intended || !report.paused
        load({
          startTime: startsOver ? 0 : getCurrentTime(),
          autoplay: startsOver || continues || (!played && autoplay.value),
          replacesSource: true,
        })
      })

      const getCurrentTime = () => state.position()

      const startsAtNormalSpeed = () => props.isLive || props.videoIsMusic || store.getters.getTabMusicMode(tabId) ||
        sponsorBlock.shared.hasSponsorBlockMusicOfftopicSegment.value

      /** The player's state for the one that replaces it after a reload or engine switch, or null before the app reported any. */
      function getPlayerHandoffState() {
        if (!hasReported) return null
        return {
          playbackRate: report.rate,
          ...report.handoff,
          wasPlaying: !report.paused || report.intended,
        }
      }

      function cancelOnlineRetry() {
        if (retryOnline) window.removeEventListener('online', retryOnline)
        retryOnline = null
      }

      /** @param {import('./playerState.js').NativePlayerError} data */
      function handleError(data) {
        const error = toPlayerError(data)
        if (error.code === ErrorCode.HTTP_ERROR && !navigator.onLine) {
          // The recovery keeps the stream until the device is online again
          cancelOnlineRetry()
          retryOnline = () => {
            cancelOnlineRetry()
            command('retry')
          }
          window.addEventListener('online', retryOnline)
        }
        emit('error', error)
      }

      /** Set from a seek until the player plays on, or is ready to. @type {ReturnType<typeof setTimeout> | null} */
      let seekTimer = null
      let seekPending = false

      function startSeek() {
        seekPending = true
        if (seekTimer !== null) clearTimeout(seekTimer)
        seekTimer = setTimeout(() => {
          seekTimer = null
          settleSeek()
        }, SEEK_SETTLE_MS)
      }

      /** The app only reports the position while it moves, but the chapters and the transcript show where a paused video is. */
      function tellPositionWhilePaused() {
        if (report.paused && !report.ended) emit('timeupdate', report.position)
      }

      function settleSeek() {
        if (!seekPending || seekTimer !== null || report.buffering || destroyed) return
        seekPending = false
        emit('seeked', report.position)
        tellPositionWhilePaused()
      }

      /** @type {NativePlayer['handleEvent']} */
      function handleEvent(name, data, reported) {
        if (destroyed) return
        const wasBuffering = report.buffering
        if (reported) {
          hasReported = true
          state.update(reported)
        }
        if (report.buffering && !wasBuffering && !report.paused) emit('waiting')
        settleSeek()
        switch (name) {
          case 'state':
            return
          case 'restored':
            // The core restarted. The app goes on with this video as the viewer left it.
            played = true
            return
          case 'loaded':
            state.update({ loaded: true, duration: data?.duration ?? report.duration })
            releasePlaybackStartup()
            emit('loaded', { duration: data?.duration ?? NaN, width: data?.width ?? 0, height: data?.height ?? 0, undecodedTrack: data?.undecodedTrack ?? null })
            if (props.resumePlayback || suppressInitialAutoplay) emit('resume-playback-after-sabr-reload-done')
            voiceOver.handleLoaded()
            if (report.position > 0) tellPositionWhilePaused()
            return
          case 'timeupdate':
            if (!report.hasPosition) state.update({ hasPosition: true })
            emit('timeupdate', report.position)
            sponsorBlock.handleTimeUpdate(report.position)
            return
          case 'ended':
            state.update({ ended: true, paused: true })
            emit('ended', data?.sleepTimer === true)
            return
          case 'error':
            releasePlaybackStartup()
            handleError(data)
            return
        }
        if (name === 'play' || name === 'playing') played = true
        if (name === 'viewerSeek' || name === 'seeking') {
          // The report still has the position before the jump
          if (data?.position === undefined) startSeek()
          else moveTo(data.position)
        }
        const forward = EVENTS[name]
        if (!forward) throw new Error(`The player reported an unknown event ${name}`)
        forward(emit, data ?? {})
        if (name === 'rate' && data.userSet && !startsAtNormalSpeed()) rememberPlaybackSpeed(store, props.channelId, data.value)
      }

      onPlayer({ id, state, sponsorBlock, voiceOver, boost, handleEvent })
      onBeforeUnmount(() => {
        cancelOnlineRetry()
        if (seekTimer !== null) clearTimeout(seekTimer)
        releasePlaybackStartup()
        destroyPlayer()
        onPlayer(null)
      })

      function destroyPlayer() {
        if (!destroyed) {
          command('release')
          destroyed = true
        }
        // The native player keeps its window mode, such as fullscreen, for the next video.
        return Promise.resolve({
          startNextVideoInFullscreen: false,
          startNextVideoInPortraitFullscreen: false,
          startNextVideoInFullscreenOrientation: null,
          startNextVideoInDeviceLandscape: false,
          startNextVideoInFullwindow: false,
          startNextVideoInPip: false,
          autoPictureInPictureState: null,
          dockedPanels: [],
        })
      }

      const methods = {
        get hasLoaded() { return report.loaded },
        get hasPlaybackPosition() { return report.hasPosition },
        get presentedOutsideTab() { return report.outsideTab },
        getMiniPlayerHandoffHeight: () => 0,
        isPaused: () => report.paused,
        isPlaybackIntended: () => report.intended || !report.paused,
        isInPictureInPicture: () => report.pictureInPicture,
        hasEnded: () => report.ended,
        isRepeating: () => report.repeating,
        play: async () => command('play'),
        pause: () => command('pause'),
        /**
         * @param {number} position
         * @param {boolean} [recordSeek] whether the seek can be undone
         */
        setCurrentTime(position, recordSeek = false) {
          moveTo(position)
          command('seek', { position, recordSeek })
        },
        getCurrentTime,
        stopAutoplay: () => command('showEndScreen'),
        retryStreaming() {
          if (destroyed) return false
          command('retry')
          return true
        },
        getSabrUrl: () => report.sabrUrl,
        getPlayerHandoffState,
        prepareRecoverySourceSwitch() { recoverySourceSwitch = true },
        destroyPlayer,
        // Shorts keep their positions in the session, and the native player
        // decides which of their streams stay loaded. A Short that comes back
        // loads its streams again, so its old error needs no answer.
        suspendForShortsNavigation: () => command('pause'),
        deferErrorUntilActivated: () => {},
        captureShortsFrame: async () => null,
        // Panels are native, so these only tell the app to show or close them.
        /**
         * @param {string} panel
         * @param {boolean} open
         */
        setDockedPanel: (panel, open) => command('dockPanel', { panel, open }),
        reopenClosingDockPanel: () => false,
        dismissFullscreenTranscript: () => command('dockPanel', { panel: 'transcript', open: false }),
        /** @param {number} startTime */
        copyChapterTimestamp: startTime => command('copyTimestamp', { position: startTime }),
        /** @param {number} index */
        toggleChapterLoop: index => command('toggleChapterLoop', { index }),
        toggleSponsorBlockInfo: sponsorBlock.shared.toggleSponsorBlockInfo,
        closeSponsorBlockInfo: sponsorBlock.shared.closeSponsorBlockInfo,
        refreshSponsorBlockInfo: sponsorBlock.shared.refreshSponsorBlockInfo,
        voteOnSponsorBlockInfoSegment: sponsorBlock.shared.voteOnSponsorBlockInfoSegment,
        changeSponsorBlockInfoSegmentCategory: sponsorBlock.shared.changeSponsorBlockInfoSegmentCategory,
        copyAndDownvoteSponsorBlockInfoSegment: sponsorBlock.shared.copyAndDownvoteSponsorBlockInfoSegment,
        /** @param {string} uuid */
        skipSponsorBlockInfoSegment(uuid) {
          /** @type {any[]} */
          const segments = sponsorBlock.shared.sponsorBlockInfoSegments.value
          const segment = segments.find(item => item.uuid === uuid)
          if (segment?.actionType === 'mute') command('muteSegment', { uuid, startTime: segment.startTime, endTime: segment.endTime })
          else sponsorBlock.allowSeek(() => sponsorBlock.shared.skipSponsorBlockInfoSegment(uuid))
        },
      }
      extend?.(methods, { report, props, command, emit })
      expose(methods)
      return () => null
    },
  }
}
