import { computed, toRef } from 'vue'
import shaka from 'shaka-player'

import { KeyboardShortcuts, PlayerIcons, SPONSORBLOCK_ICON_VIEWBOX, ZOOM_IN_ICON_VIEWBOX } from '../../../../constants'
import i18n from '../../../i18n/index'
import store from '../../../store/index'
import { enterAndroidPictureInPicture } from '../../../helpers/androidUi'
import { appendTimestamp, getInvidiousVideoUrl, getYoutubeVideoShareUrl } from '../../../helpers/share'
import { copyToClipboard, localizeAndAddKeyboardShortcutToActionTitle } from '../../../helpers/utils'
import { DEFAULT_VIDEO_ZOOM, formatVideoZoom, VIDEO_ZOOM_LEVELS, VIDEO_ZOOM_STEP } from '../../../helpers/player/videoZoom'
import { DEFAULT_VOLUME_BOOST, VOLUME_BOOST_LEVELS, VOLUME_BOOST_STEP } from '../../../helpers/player/volumeBoost'
import { AbRepeatControl } from '../player-components/AbRepeatControl'
import { ActionButton } from '../player-components/ActionButton'
import { AudioTrackSelection } from '../player-components/AudioTrackSelection'
import { AutoplayToggle } from '../player-components/AutoplayToggle'
import { BooleanSettingButton } from '../player-components/BooleanSettingButton'
import { CaptionSelection } from '../player-components/CaptionSelection'
import { CaptionStyleResetButton } from '../player-components/CaptionStyleResetButton'
import {
  CAPTION_BACKGROUND_OPACITY_SLIDER,
  CAPTION_FONT_SIZE_SLIDER,
  CaptionStyleSlider,
} from '../player-components/CaptionStyleSlider'
import { CaptionToggleButton } from '../player-components/CaptionToggleButton'
import { ChapterOverlayButton } from '../player-components/ChapterOverlayButton'
import { FtPlaybackAdjustedTime } from '../player-components/FtPlaybackAdjustedTime'
import { FullWindowButton } from '../player-components/FullWindowButton'
import { LegacyQualitySelection } from '../player-components/LegacyQualitySelection'
import { LevelSelection } from '../player-components/LevelSelection'
import { LoopButton } from '../player-components/LoopButton'
import { PictureInPictureButton } from '../player-components/PictureInPictureButton'
import { QualitySelection } from '../player-components/QualitySelection'
import { QuickPlaybackRateBar } from '../player-components/QuickPlaybackRateBar'
import { ScreenshotButton } from '../player-components/ScreenshotButton'
import { SeekHistoryMenu } from '../player-components/SeekHistoryMenu'
import { SkipButton } from '../player-components/SkipButton'
import { SleepTimer } from '../player-components/SleepTimer'
import { SponsorBlockHighlightButton } from '../player-components/SponsorBlockHighlightButton'
import { StatsButton } from '../player-components/StatsButton'
import { TheatreModeButton } from '../player-components/TheatreModeButton'
import { VideoRotationSelection } from '../player-components/VideoRotationSelection'
import { VoiceOverTranslationButton } from '../player-components/VoiceOverTranslationButton'
import { resetCaptionSettings } from './useCaptionDisplay'
import { findMatchingTextTrack } from './useCaptionTracks'

const { t } = i18n.global

/**
 * The player state and actions that the controls use, from the player that registers them.
 * @typedef {import('./usePlayerControls').PlayerControlsOptions & {
 *   currentChapterEndSeconds: import('vue').ComputedRef<number | null>,
 *   currentChapterTitle: import('vue').ComputedRef<string>,
 *   quickPlaybackRates: import('../player-components/QuickPlaybackRateBar').PlaybackRates,
 *   toggleVideoInfo: () => void,
 * }} OwnElementContext
 */

/** Shaka's registries of the places where a control can be. */
const REGISTRIES = {
  controls: shaka.ui.Controls,
  bigControls: { registerElement: (name, factory) => shaka.ui.Controls.registerBigElement(name, factory) },
  overflow: shaka.ui.OverflowMenu,
  contextMenu: shaka.ui.ContextMenu,
}

/**
 * @typedef {object} OwnElement
 * @property {string} name the name in Shaka's layout configuration
 * @property {(keyof typeof REGISTRIES)[]} registries where the control can be placed
 * @property {() => boolean} [available] leaves the control out when it returns false
 * @property {(ctx: OwnElementContext, rootElement: HTMLElement, controls: shaka.ui.Controls) => shaka.extern.IUIElement} create
 */

const isAndroid = () => process.env.IS_ANDROID

/**
 * @param {string} name
 * @param {string} className
 * @param {'start' | 'end' | 'menu' | 'cancel' | 'clear'} type
 * @param {string} iconPath
 * @param {() => string} getLabel
 * @param {string} shortcut
 * @returns {OwnElement}
 */
function sponsorBlockButton(name, className, type, iconPath, getLabel, shortcut) {
  return {
    name,
    registries: ['controls'],
    create: ({ sponsorBlock }, rootElement, controls) => new ActionButton({
      classNames: [className, 'shaka-tooltip', 'ft-shaka-sponsorblock-button'],
      icon: { path: iconPath, viewBox: SPONSORBLOCK_ICON_VIEWBOX },
      getLabel: () => localizeAndAddKeyboardShortcutToActionTitle(getLabel(), shortcut),
      onClick: sponsorBlock.sponsorBlockSubmissionActions[type],
      isAvailable: () => sponsorBlock.sponsorBlockSubmissionVisibleButtons.value.includes(type),
    }, rootElement, controls),
  }
}

/**
 * @param {'youtube' | 'invidious'} backend
 * @param {boolean} includeTimestamp
 * @returns {OwnElement}
 */
function copyVideoUrlButton(backend, includeTimestamp) {
  /** @param {OwnElementContext} ctx */
  function getUrl({ props, video }) {
    const playlistId = props.playlistId && store.getters.getPlaylist(props.playlistId) == null ? props.playlistId : ''
    const url = props.externalUrl || (backend === 'invidious'
      ? getInvidiousVideoUrl(store.getters.getCurrentInvidiousInstanceUrl, props.videoId, playlistId)
      : getYoutubeVideoShareUrl(props.videoId, playlistId))
    return includeTimestamp ? appendTimestamp(url, Math.floor(video.value.currentTime)) : url
  }

  function getSuccessMessage(props) {
    if (includeTimestamp) return t('Share.Timestamp Link Copied')
    if (props.externalUrl) return null
    return backend === 'invidious' ? t('Share.Invidious URL copied to clipboard') : t('Share.YouTube URL copied to clipboard')
  }

  function getLabel(props) {
    const label = props.externalUrl
      ? t('Share.Copy Link')
      : backend === 'invidious' ? t('Video.Copy Invidious Link') : t('Video.Copy YouTube Link')
    return includeTimestamp ? `${label} (${t('Share.Include Timestamp')})` : label
  }

  return {
    name: `ft_copy_${backend}_video_url${includeTimestamp ? '_at_current_time' : ''}`,
    registries: ['contextMenu'],
    create: (ctx, rootElement, controls) => new ActionButton({
      classNames: ['copy-video-url-button', 'shaka-no-propagation'],
      icon: shaka.ui.Enums.MaterialDesignSVGIcons.COPY,
      getLabel: () => getLabel(ctx.props),
      onClick: () => {
        copyToClipboard(getUrl(ctx), { messageOnSuccess: getSuccessMessage(ctx.props) })
        rootElement.classList.add('shaka-hidden')
      },
    }, rootElement, controls),
  }
}

/**
 * The controls that the player adds to Shaka's or replaces.
 * @type {OwnElement[]}
 */
const OWN_ELEMENTS = [
  {
    name: 'ft_timestamp_note',
    registries: ['controls', 'overflow'],
    create: (ctx, rootElement, controls) => new ActionButton({
      classNames: ['timestamp-note-button', 'shaka-tooltip'],
      icon: PlayerIcons.EDIT_NOTE_DEFAULT,
      getLabel: () => localizeAndAddKeyboardShortcutToActionTitle(
        t('Video.Player.Timestamp Notes.Take Note'),
        KeyboardShortcuts.VIDEO_PLAYER.GENERAL.TAKE_TIMESTAMP_NOTE
      ),
      onClick: ctx.takeTimestampNote,
    }, rootElement, controls),
  },
  {
    name: 'ft_timestamp_marker',
    registries: ['controls', 'overflow'],
    create: (ctx, rootElement, controls) => new ActionButton({
      classNames: ['timestamp-marker-button', 'shaka-tooltip'],
      icon: PlayerIcons.FLAG_DEFAULT,
      getLabel: () => localizeAndAddKeyboardShortcutToActionTitle(
        t('Video.Player.Timestamp Notes.Add Marker'),
        KeyboardShortcuts.VIDEO_PLAYER.GENERAL.ADD_TIMESTAMP_MARKER
      ),
      onClick: ctx.addTimestampMarker,
    }, rootElement, controls),
  },
  {
    name: 'quality',
    registries: ['controls', 'overflow'],
    create: (_ctx, rootElement, controls) => new QualitySelection(rootElement, controls),
  },
  {
    name: 'captions',
    registries: ['controls', 'overflow'],
    // Shaka's factory registry is process-global, so this factory can be
    // invoked briefly while another player instance is being created.
    // Always use the player belonging to these controls instead of the
    // component's player, which may already have been destroyed.
    create: (ctx, rootElement, controls) => new CaptionSelection(
      ctx.events,
      () => controls.getPlayer().isLive() ? [] : ctx.props.captionTranslations,
      caption => Boolean(findMatchingTextTrack(controls.getPlayer().getTextTracks(), caption)?.active),
      caption => ctx.captionTracks.selectCaptionTranslation(caption, controls.getPlayer()),
      {
        getOptions: () => {
          if (controls.getPlayer().isLive()) return []
          // The main track can't be shown a second time
          const activeTrack = controls.getPlayer().getTextTracks().find(track => track.active)
          return ctx.props.captions.filter(caption => !ctx.secondaryCaptions.isShownAsMainCaption(caption, activeTrack))
        },
        isAvailable: () => {
          if (controls.getPlayer().isLive() || ctx.props.captions.length === 0) return false
          const activeTrack = controls.getPlayer().getTextTracks().find(track => track.active)
          // A translated main track leaves even a video's only original track free to show as the second one,
          // and a remembered secondary track always needs a way to turn it off
          return ctx.secondaryCaptions.getSecondaryCaption() !== null || (activeTrack
            ? ctx.props.captions.some(caption => !ctx.secondaryCaptions.isShownAsMainCaption(caption, activeTrack))
            : ctx.props.captions.length > 1)
        },
        isSelected: caption => caption === ctx.secondaryCaptions.getSecondaryCaption(),
        select: ctx.secondaryCaptions.selectSecondaryCaption,
      },
      {
        // Shaka can only add text tracks to a loaded video that isn't live
        isAvailable: () => {
          const captionPlayer = controls.getPlayer()
          const loadMode = captionPlayer.getLoadMode()
          return (loadMode === shaka.Player.LoadMode.MEDIA_SOURCE || loadMode === shaka.Player.LoadMode.SRC_EQUALS) &&
            !captionPlayer.isLive()
        },
        load: () => ctx.captionTracks.loadLocalCaption(controls.getPlayer()),
      },
      { getOffset: ctx.captionDisplay.getCaptionTimingOffset, setOffset: ctx.captionDisplay.updateCaptionTiming },
      rootElement,
      controls
    ),
  },
  {
    // Shaka's reset would restore its own defaults, which don't keep the position
    name: 'captions-style-reset',
    registries: ['controls', 'overflow'],
    create: (_ctx, rootElement, controls) => new CaptionStyleResetButton(resetCaptionSettings, rootElement, controls),
  },
  // Shaka's font size and background opacity menus only offer a few fixed values
  {
    name: 'captions-size',
    registries: ['controls', 'overflow'],
    create: (_ctx, rootElement, controls) => new CaptionStyleSlider(CAPTION_FONT_SIZE_SLIDER, rootElement, controls),
  },
  {
    name: 'captions-background-opacity',
    registries: ['controls', 'overflow'],
    create: (_ctx, rootElement, controls) => new CaptionStyleSlider(CAPTION_BACKGROUND_OPACITY_SLIDER, rootElement, controls),
  },
  {
    name: 'ft_caption_toggle',
    registries: ['controls'],
    create: (ctx, rootElement, controls) => new CaptionToggleButton(ctx.captionTracks.toggleCaptions, rootElement, controls),
  },
  {
    name: 'ft_chapters',
    registries: ['controls', 'overflow'],
    create: (ctx, rootElement, controls) => new ChapterOverlayButton(
      ctx.currentChapterTitle,
      ctx.chaptersAvailable,
      ctx.presentation.isFullscreenOrFullWindow()
        ? ctx.chaptersOverlay.showChaptersOverlay.value
        : ctx.props.sidebarChaptersOpen,
      ctx.events,
      rootElement,
      controls
    ),
  },
  {
    name: 'ft_ambient_mode',
    registries: ['overflow'],
    create: (_ctx, rootElement, controls) => new BooleanSettingButton({
      value: computed(() => store.getters.getAmbientMode),
      updateValue: value => store.dispatch('updateAmbientMode', value),
      className: 'ambient-mode-button',
      icon: PlayerIcons.LIGHT_MODE_FILLED,
      getLabel: () => t('Global.Ambient Mode'),
    }, rootElement, controls),
  },
  {
    name: 'ft_music_visualizer',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new BooleanSettingButton({
      value: ctx.musicAudio.musicVisualizer,
      updateValue: value => store.dispatch('updateMusicVisualizer', value),
      className: 'music-visualizer-button',
      icon: PlayerIcons.INSERT_CHART_FILLED,
      getLabel: () => t('Settings.Player Settings.Music Visualizer'),
    }, rootElement, controls),
  },
  {
    name: 'ft_music_mode',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new BooleanSettingButton({
      value: ctx.musicMode,
      updateValue: value => store.commit('setTabMusicMode', { tabId: ctx.mediaTabId, value }),
      className: 'music-mode-button',
      mappedIcon: 'headphones',
      getLabel: () => t('Video.Player.Music Mode'),
    }, rootElement, controls),
  },
  {
    name: 'ft_video_zoom',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new LevelSelection({
      value: ctx.videoZoomGestures.videoZoom,
      updateValue: ctx.videoZoomGestures.updateVideoZoom,
      levels: VIDEO_ZOOM_LEVELS,
      step: VIDEO_ZOOM_STEP,
      defaultLevel: DEFAULT_VIDEO_ZOOM,
      formatLevel: zoom => zoom === DEFAULT_VIDEO_ZOOM ? t('Video.Player.Zoom.Off') : formatVideoZoom(zoom),
      getLabel: () => t('Video.Player.Zoom.Zoom'),
      icon: { path: PlayerIcons.ZOOM_IN_ROUNDED, viewBox: ZOOM_IN_ICON_VIEWBOX },
      className: 'video-zoom',
    }, rootElement, controls),
  },
  {
    name: 'ft_volume_boost',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new LevelSelection({
      value: ctx.audioGains.volumeBoost,
      updateValue: ctx.audioGains.updateVolumeBoost,
      levels: VOLUME_BOOST_LEVELS,
      step: VOLUME_BOOST_STEP,
      defaultLevel: DEFAULT_VOLUME_BOOST,
      formatLevel: boost => boost === DEFAULT_VOLUME_BOOST
        ? t('Video.Player.Volume Boost.Off')
        : `${Math.round(boost * 100)}%`,
      getLabel: () => t('Video.Player.Volume Boost.Volume Boost'),
      mappedIcon: 'volume-high',
      className: 'volume-boost',
    }, rootElement, controls),
  },
  {
    name: 'ft_mono_audio',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new BooleanSettingButton({
      value: ctx.audioGains.monoAudio,
      updateValue: value => store.commit('setTabMonoAudio', { tabId: ctx.mediaTabId, value }),
      className: 'mono-audio-button',
      mappedIcon: 'speaker',
      getLabel: () => t('Settings.Player Settings.Mono Audio'),
    }, rootElement, controls),
  },
  {
    name: 'ft_lights_off',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new BooleanSettingButton({
      value: ctx.lightsOff,
      updateValue: value => store.commit('setTabLightsOff', { tabId: ctx.mediaTabId, value }),
      className: 'lights-off-button',
      mappedIcon: 'moon',
      getLabel: () => localizeAndAddKeyboardShortcutToActionTitle(
        t('Settings.Player Settings.Lights Off'),
        KeyboardShortcuts.VIDEO_PLAYER.GENERAL.TOGGLE_LIGHTS_OFF
      ),
    }, rootElement, controls),
  },
  {
    name: 'ft_hide_video',
    registries: ['controls', 'overflow'],
    create: (ctx, rootElement, controls) => new BooleanSettingButton({
      value: ctx.hideVideo,
      updateValue: value => store.commit('setTabHideVideo', { tabId: ctx.mediaTabId, value }),
      className: 'hide-video-button',
      // Like the caption toggle, the icon shows whether the video is visible.
      mappedIcon: 'video',
      activeMappedIcon: 'video-slash',
      getLabel: () => localizeAndAddKeyboardShortcutToActionTitle(
        t('Video.Player.Hide Video'),
        KeyboardShortcuts.VIDEO_PLAYER.GENERAL.TOGGLE_HIDE_VIDEO
      ),
    }, rootElement, controls),
  },
  {
    name: 'ft_mirror_video',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new BooleanSettingButton({
      value: ctx.mirrorVideo,
      updateValue: value => store.commit('setTabMirrorVideo', { tabId: ctx.mediaTabId, videoId: ctx.mediaKey.value, value }),
      className: 'mirror-video-button',
      mappedIcon: 'flip-horizontal',
      getLabel: () => t('Settings.Player Settings.Mirror Video'),
    }, rootElement, controls),
  },
  {
    name: 'ft_rotate_video',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new VideoRotationSelection({
      value: ctx.videoRotation,
      updateValue: ctx.setVideoRotation,
    }, rootElement, controls),
  },
  {
    name: 'ft_skip_silence',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new BooleanSettingButton({
      value: ctx.musicAudio.skipSilence,
      updateValue: ctx.musicAudio.updateSkipSilence,
      className: 'skip-silence-button',
      icon: PlayerIcons.SKIP_NEXT_FILLED,
      getLabel: () => localizeAndAddKeyboardShortcutToActionTitle(
        t('Settings.Player Settings.Skip Silence'),
        KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.TOGGLE_SKIP_SILENCE
      ),
    }, rootElement, controls),
  },
  {
    name: 'ft_voice_over_translation',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new VoiceOverTranslationButton(
      ctx.voiceOver.voiceOverTranslation.state,
      ctx.voiceOver.voiceOverTranslation.enabled,
      ctx.voiceOver.voiceOverTranslation.toggle,
      rootElement,
      controls
    ),
  },
  {
    name: 'ft_sleep_timer',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new SleepTimer(
      ctx.sleepTimer,
      !ctx.isLive.value,
      ctx.currentChapterEndSeconds,
      rootElement,
      controls
    ),
  },
  {
    name: 'ft_seek_history',
    registries: ['overflow'],
    create: ({ seekHistoryNavigation }, rootElement, controls) => new SeekHistoryMenu(
      seekHistoryNavigation.seekHistory,
      seekHistoryNavigation.seekHistoryChapters,
      seekHistoryNavigation.selectSeekHistoryEntry,
      rootElement,
      controls
    ),
  },
  {
    name: 'ft_ab_repeat',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new AbRepeatControl(ctx.abRepeat, rootElement, controls),
  },
  {
    name: 'ft_android_picture_in_picture',
    registries: ['controls', 'overflow'],
    available: isAndroid,
    create: (ctx, rootElement, controls) => new ActionButton({
      classNames: ['shaka-pip-button', 'shaka-tooltip', 'shaka-no-propagation'],
      icon: shaka.ui.Enums.MaterialDesignSVGIcons.PIP,
      getLabel: () => t('KeyboardShortcutPrompt.Picture in Picture'),
      onClick: () => {
        enterAndroidPictureInPicture(ctx.video.value).catch(error => {
          console.error('Failed to enter Android Picture-in-Picture:', error)
        })
      },
    }, rootElement, controls),
  },
  {
    name: 'ft_picture_in_picture',
    registries: ['controls', 'overflow'],
    create: (_ctx, rootElement, controls) => new PictureInPictureButton(rootElement, controls),
  },
  {
    name: 'ft_video_info',
    registries: ['overflow'],
    // For Shorts, and for full screen videos whose title, which also opens it, is hidden.
    // Outside full screen and full window, the information is on the page.
    create: (ctx, rootElement, controls) => new ActionButton({
      classNames: ['video-info-button', 'shaka-no-propagation'],
      icon: PlayerIcons.INFO_FILLED,
      getLabel: () => t('Video.Metadata'),
      isAvailable: () => ctx.props.shortsPlayer || ctx.presentation.isFullscreenOrFullWindow(),
      onClick: () => {
        controls.hideSettingsMenus()
        ctx.toggleVideoInfo()
      },
    }, rootElement, controls),
  },
  {
    name: 'ft_lock_controls',
    registries: ['overflow'],
    available: isAndroid,
    create: (ctx, rootElement, controls) => new ActionButton({
      classNames: ['lock-controls-button', 'shaka-no-propagation'],
      mappedIcon: 'lock',
      getLabel: () => t('Video.Player.Lock Controls.Lock Controls'),
      isAvailable: ctx.presentation.isPlayerFullscreenOrFullWindow,
      onClick: () => {
        controls.hideSettingsMenus()
        ctx.touchControlsLock.lockTouchControls()
      },
    }, rootElement, controls),
  },
  {
    name: 'ft_rotate_screen',
    registries: ['controls', 'overflow'],
    available: () => process.env.IS_CAPACITOR,
    create: (ctx, rootElement, controls) => new ActionButton({
      classNames: ['rotate-screen-button', 'shaka-tooltip'],
      mappedIcon: 'screen-rotation',
      getLabel: () => t('Video.Player.Rotate Screen'),
      // Android's rotation fullscreen and iOS's fullscreen are full window.
      isAvailable: () => ctx.presentation.fullscreenOrFullWindow.value,
      onClick: () => {
        controls.hideSettingsMenus()
        ctx.rotationFullscreen.rotateScreen()
      },
    }, rootElement, controls),
  },
  copyVideoUrlButton('youtube', false),
  copyVideoUrlButton('youtube', true),
  copyVideoUrlButton('invidious', false),
  copyVideoUrlButton('invidious', true),
  {
    name: 'ft_loop',
    registries: ['contextMenu', 'overflow', 'controls'],
    create: (ctx, rootElement, controls) => new LoopButton({
      active: ctx.videoLoop.loopActive,
      // The A-B repeat entry replaces the loop entry in the menu while a
      // range exists, unless it is hidden.
      isHiddenInMenu: () => ctx.abRepeat.abRepeatAvailable.value &&
        !store.getters.getHiddenPlayerMenuControls.includes('abRepeat'),
      toggle: ctx.videoLoop.toggleLoop,
    }, rootElement, controls),
  },
  sponsorBlockButton('ft_sponsorblock_start', 'sponsorblock-start-button', 'start', PlayerIcons.SPONSORBLOCK_START,
    () => t('Video.Player.SponsorBlock.StartSegmentNow'), KeyboardShortcuts.VIDEO_PLAYER.SPONSORBLOCK.START_SPONSORBLOCK_SEGMENT),
  sponsorBlockButton('ft_sponsorblock_end', 'sponsorblock-end-button', 'end', PlayerIcons.SPONSORBLOCK_STOP,
    () => t('Video.Player.SponsorBlock.SetSegmentEndNow'), KeyboardShortcuts.VIDEO_PLAYER.SPONSORBLOCK.END_SPONSORBLOCK_SEGMENT),
  sponsorBlockButton('ft_sponsorblock_open_menu', 'sponsorblock-open-menu-button', 'menu', PlayerIcons.SPONSORBLOCK_UPLOAD,
    () => t('Video.Player.SponsorBlock.OpenSubmissionMenu'), KeyboardShortcuts.VIDEO_PLAYER.SPONSORBLOCK.OPEN_SPONSORBLOCK_SUBMISSION_MENU),
  sponsorBlockButton('ft_sponsorblock_cancel', 'sponsorblock-cancel-button', 'cancel', PlayerIcons.SPONSORBLOCK_CANCEL,
    () => t('Video.Player.SponsorBlock.CancelCurrentSegment'), KeyboardShortcuts.VIDEO_PLAYER.SPONSORBLOCK.CANCEL_SPONSORBLOCK_SEGMENT),
  sponsorBlockButton('ft_sponsorblock_clear', 'sponsorblock-clear-button', 'clear', PlayerIcons.SPONSORBLOCK_DELETE,
    () => t('Video.Player.SponsorBlock.ClearSegments'), KeyboardShortcuts.VIDEO_PLAYER.SPONSORBLOCK.CLEAR_SPONSORBLOCK_SEGMENTS),
  {
    name: 'ft_sponsorblock_highlight',
    registries: ['controls'],
    create: ({ sponsorBlock }, rootElement, controls) => new SponsorBlockHighlightButton(
      sponsorBlock.sponsorBlockHighlightState,
      sponsorBlock.skipToSponsorBlockHighlight,
      rootElement,
      controls
    ),
  },
  {
    name: 'ft_playback_adjusted_time',
    registries: ['controls'],
    create: (ctx, rootElement, controls) => new FtPlaybackAdjustedTime(
      ctx.showPlaybackRateAdjustedTimestamp,
      ctx.events,
      rootElement,
      controls
    ),
  },
  {
    name: 'ft_quick_playback_rate_bar',
    registries: ['controls'],
    create: (ctx, rootElement, controls) => new QuickPlaybackRateBar(ctx.quickPlaybackRates, ctx.events, rootElement, controls),
  },
  // FreeTube's controls
  {
    name: 'ft_audio_tracks',
    registries: ['controls', 'overflow'],
    create: (ctx, rootElement, controls) => new AudioTrackSelection(rootElement, controls, ctx.audioTracks.handleAudioTrackPicked),
  },
  {
    name: 'ft_autoplay_toggle',
    registries: ['controls', 'overflow'],
    create: (ctx, rootElement, controls) => new AutoplayToggle(ctx.props.autoplayToggleEnabled, ctx.events, rootElement, controls),
  },
  {
    name: 'ft_full_window',
    registries: ['controls', 'overflow'],
    create: (ctx, rootElement, controls) => new FullWindowButton(ctx.presentation.fullWindowEnabled.value, ctx.events, rootElement, controls),
  },
  {
    name: 'ft_legacy_quality',
    registries: ['controls', 'overflow'],
    create: (ctx, rootElement, controls) => new LegacyQualitySelection(
      () => ctx.activeLegacyFormat.value,
      ctx.props.legacyFormats,
      ctx.events,
      rootElement,
      controls
    ),
  },
  {
    name: 'ft_screenshot',
    registries: ['controls', 'overflow'],
    create: (ctx, rootElement, controls) => new ScreenshotButton(ctx.events, rootElement, controls),
  },
  // Only offer skipping where there actually is a video to skip to. The watch
  // view knows where those come from, a playlist or the watch queue.
  {
    name: 'ft_skip_next',
    registries: ['controls', 'bigControls', 'overflow'],
    create: (ctx, rootElement, controls) => new SkipButton(ctx.events, toRef(ctx.props, 'canSkipNext'), rootElement, controls, 'next'),
  },
  {
    name: 'ft_skip_previous',
    registries: ['controls', 'bigControls', 'overflow'],
    create: (ctx, rootElement, controls) => new SkipButton(ctx.events, toRef(ctx.props, 'canSkipPrevious'), rootElement, controls, 'previous'),
  },
  {
    name: 'ft_stats',
    registries: ['contextMenu'],
    create: (ctx, rootElement, controls) => new StatsButton(ctx.playerStats.showStats.value, ctx.events, rootElement, controls),
  },
  {
    name: 'ft_theatre_mode',
    registries: ['controls', 'overflow'],
    create: (ctx, rootElement, controls) => new TheatreModeButton(ctx.props.useTheatreMode, ctx.events, rootElement, controls),
  },
]

/**
 * Registers {@linkcode OWN_ELEMENTS} with one factory per control, bound to a player's context.
 * @param {OwnElementContext} ctx
 * @param {ReturnType<typeof import('./customControlRegistry').createCustomControlRegistry>['registerOwnElement']} register
 */
export function registerOwnElements(ctx, register) {
  for (const { name, registries, available, create } of OWN_ELEMENTS) {
    if (available && !available()) continue

    /** @type {shaka.extern.IUIElement.Factory} */
    const factory = { create: (rootElement, controls) => create(ctx, rootElement, controls) }
    for (const registry of registries) {
      register(REGISTRIES[registry], name, factory)
    }
  }
}
