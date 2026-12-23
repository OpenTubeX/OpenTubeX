import shaka from 'shaka-player'

import { KeyboardShortcuts, PlayerIcons, ZOOM_IN_ICON_VIEWBOX } from '../../../../constants'
import i18n from '../../../i18n/index'
import store from '../../../store/index'
import { addKeyboardShortcutToActionTitle } from '../../../helpers/utils'
import { DEFAULT_VIDEO_ZOOM, formatVideoZoom, VIDEO_ZOOM_LEVELS, VIDEO_ZOOM_STEP } from '../../../helpers/player/videoZoom'
import { DEFAULT_VOLUME_BOOST, VOLUME_BOOST_LEVELS, VOLUME_BOOST_STEP } from '../../../helpers/player/volumeBoost'
import { AbRepeatControl } from '../player-components/AbRepeatControl'
import { AndroidPictureInPictureButton } from '../player-components/AndroidPictureInPictureButton'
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
import { CopyVideoUrlButton } from '../player-components/CopyVideoUrlButton'
import { FtPlaybackAdjustedTime } from '../player-components/FtPlaybackAdjustedTime'
import { LevelSelection } from '../player-components/LevelSelection'
import { LockControlsButton } from '../player-components/LockControlsButton'
import { LoopButton } from '../player-components/LoopButton'
import { PictureInPictureButton } from '../player-components/PictureInPictureButton'
import { QualitySelection } from '../player-components/QualitySelection'
import { QuickPlaybackRateBar } from '../player-components/QuickPlaybackRateBar'
import { RotateScreenButton } from '../player-components/RotateScreenButton'
import { SeekHistoryMenu } from '../player-components/SeekHistoryMenu'
import { SleepTimer } from '../player-components/SleepTimer'
import { SponsorBlockControlButton } from '../player-components/SponsorBlockControlButton'
import { SponsorBlockHighlightButton } from '../player-components/SponsorBlockHighlightButton'
import { TimestampMarkerButton } from '../player-components/TimestampMarkerButton'
import { TimestampNoteButton } from '../player-components/TimestampNoteButton'
import { VideoInfoButton } from '../player-components/VideoInfoButton'
import { VideoRotationSelection } from '../player-components/VideoRotationSelection'
import { VoiceOverTranslationButton } from '../player-components/VoiceOverTranslationButton'

const { t } = i18n.global

/**
 * The player state and actions that OpenTubeX's controls use, from the player
 * that registers them.
 * @typedef {object} OwnElementContext
 * @property {EventTarget} events
 * @property {object} props the player's props
 * @property {string} mediaTabId
 * @property {import('vue').ComputedRef<string>} mediaKey
 * @property {import('vue').Ref<boolean>} isLive
 * @property {() => boolean} isFullscreenOrFullWindow
 * @property {() => boolean} isPlayerFullscreenOrFullWindow
 * @property {import('vue').Ref<boolean>} rotateScreenAvailable
 * @property {(textTracks: shaka.extern.Track[], caption: object) => shaka.extern.Track | null} findMatchingTextTrack
 * @property {(caption: object, player: shaka.Player) => Promise<boolean>} selectCaptionTranslation
 * @property {(caption: object, activeTrack: shaka.extern.Track | undefined) => boolean} isShownAsMainCaption
 * @property {() => object | null} getSecondaryCaption
 * @property {(caption: object | null) => void} selectSecondaryCaption
 * @property {(player: shaka.Player) => Promise<boolean>} loadLocalCaption
 * @property {() => number} getCaptionTimingOffset
 * @property {(offset: number) => void} updateCaptionTiming
 * @property {() => void} resetCaptionSettings
 * @property {() => boolean} toggleCaptions
 * @property {import('vue').ComputedRef<string>} currentChapterTitle
 * @property {import('vue').ComputedRef<boolean>} chaptersAvailable
 * @property {import('vue').Ref<boolean>} showChaptersOverlay
 * @property {import('vue').ComputedRef<number | null>} currentChapterEndSeconds
 * @property {import('vue').ComputedRef<boolean>} ambientMode
 * @property {(value: boolean) => void} updateAmbientMode
 * @property {import('vue').ComputedRef<boolean>} musicVisualizer
 * @property {(value: boolean) => void} updateMusicVisualizer
 * @property {import('vue').ComputedRef<boolean>} musicMode
 * @property {import('vue').ComputedRef<number>} videoZoom
 * @property {(value: number) => void} updateVideoZoom
 * @property {import('vue').ComputedRef<number>} volumeBoost
 * @property {(value: number) => void} updateVolumeBoost
 * @property {import('vue').ComputedRef<boolean>} monoAudio
 * @property {import('vue').ComputedRef<boolean>} lightsOff
 * @property {import('vue').ComputedRef<boolean>} hideVideo
 * @property {(value: boolean) => void} updateHideVideo
 * @property {import('vue').ComputedRef<boolean>} mirrorVideo
 * @property {import('vue').ComputedRef<number>} videoRotation
 * @property {(value: number) => void} setVideoRotation
 * @property {import('vue').ComputedRef<boolean>} skipSilence
 * @property {(value: boolean) => void} updateSkipSilence
 * @property {{ state: object, enabled: import('vue').Ref<boolean>, toggle: () => void }} voiceOverTranslation
 * @property {object} sleepTimer
 * @property {import('vue').ComputedRef<object[]>} seekHistory
 * @property {import('vue').ComputedRef<object[]>} seekHistoryChapters
 * @property {() => object} getSponsorBlockHighlightState
 * @property {import('vue').ComputedRef<boolean>} showPlaybackRateAdjustedTimestamp
 */

/** @typedef {'controls' | 'overflow' | 'contextMenu'} OwnElementRegistry */

/**
 * @typedef {object} OwnElement
 * @property {string} name the name in Shaka's layout configuration
 * @property {OwnElementRegistry[]} registries where the control can be placed
 * @property {() => boolean} [available] leaves the control out when it returns false
 * @property {(ctx: OwnElementContext, rootElement: HTMLElement, controls: shaka.ui.Controls) => shaka.extern.IUIElement} create
 */

const isAndroid = () => process.env.IS_ANDROID

/**
 * @param {string} name
 * @param {string} className
 * @param {string} eventName
 * @param {string} iconPath
 * @param {string} labelKey
 * @param {import('../player-components/SponsorBlockControlButton').SponsorBlockButtonType} type
 * @returns {OwnElement}
 */
function sponsorBlockButton(name, className, eventName, iconPath, labelKey, type) {
  return {
    name,
    registries: ['controls'],
    create: (ctx, rootElement, controls) => new SponsorBlockControlButton(ctx.events, rootElement, controls, {
      className,
      eventName,
      iconPath,
      labelKey,
      type,
    }),
  }
}

/**
 * @param {'youtube' | 'invidious'} backend
 * @param {boolean} includeTimestamp
 * @returns {OwnElement}
 */
function copyVideoUrlButton(backend, includeTimestamp) {
  return {
    name: `ft_copy_${backend}_video_url${includeTimestamp ? '_at_current_time' : ''}`,
    registries: ['contextMenu'],
    create: (_ctx, rootElement, controls) => new CopyVideoUrlButton(backend, includeTimestamp, rootElement, controls),
  }
}

/**
 * OpenTubeX's own Shaka controls, in registration order. FreeTube's controls
 * stay registered in usePlayerControls.js or with their feature.
 * @type {OwnElement[]}
 */
export const OWN_ELEMENTS = [
  {
    name: 'ft_timestamp_note',
    registries: ['controls', 'overflow'],
    create: (ctx, rootElement, controls) => new TimestampNoteButton(ctx.events, rootElement, controls),
  },
  {
    name: 'ft_timestamp_marker',
    registries: ['controls', 'overflow'],
    create: (ctx, rootElement, controls) => new TimestampMarkerButton(ctx.events, rootElement, controls),
  },
  {
    name: 'quality',
    registries: ['controls', 'overflow'],
    create: (ctx, rootElement, controls) => new QualitySelection(ctx.events, rootElement, controls),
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
      caption => Boolean(ctx.findMatchingTextTrack(controls.getPlayer().getTextTracks(), caption)?.active),
      caption => ctx.selectCaptionTranslation(caption, controls.getPlayer()),
      {
        getOptions: () => {
          if (controls.getPlayer().isLive()) return []
          // The main track can't be shown a second time
          const activeTrack = controls.getPlayer().getTextTracks().find(track => track.active)
          return ctx.props.captions.filter(caption => !ctx.isShownAsMainCaption(caption, activeTrack))
        },
        isAvailable: () => {
          if (controls.getPlayer().isLive() || ctx.props.captions.length === 0) return false
          const activeTrack = controls.getPlayer().getTextTracks().find(track => track.active)
          // A translated main track leaves even a video's only original track free to show as the second one,
          // and a remembered secondary track always needs a way to turn it off
          return ctx.getSecondaryCaption() !== null || (activeTrack
            ? ctx.props.captions.some(caption => !ctx.isShownAsMainCaption(caption, activeTrack))
            : ctx.props.captions.length > 1)
        },
        isSelected: caption => caption === ctx.getSecondaryCaption(),
        select: caption => ctx.selectSecondaryCaption(caption),
      },
      {
        // Shaka can only add text tracks to a loaded video that isn't live
        isAvailable: () => {
          const captionPlayer = controls.getPlayer()
          const loadMode = captionPlayer.getLoadMode()
          return (loadMode === shaka.Player.LoadMode.MEDIA_SOURCE || loadMode === shaka.Player.LoadMode.SRC_EQUALS) &&
            !captionPlayer.isLive()
        },
        load: () => ctx.loadLocalCaption(controls.getPlayer()),
      },
      { getOffset: ctx.getCaptionTimingOffset, setOffset: ctx.updateCaptionTiming },
      rootElement,
      controls
    ),
  },
  {
    // Shaka's reset would restore its own defaults, which don't keep the position
    name: 'captions-style-reset',
    registries: ['controls', 'overflow'],
    create: (ctx, rootElement, controls) => new CaptionStyleResetButton(ctx.resetCaptionSettings, rootElement, controls),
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
    create: (ctx, rootElement, controls) => new CaptionToggleButton(ctx.toggleCaptions, ctx.events, rootElement, controls),
  },
  {
    name: 'ft_chapters',
    registries: ['controls', 'overflow'],
    create: (ctx, rootElement, controls) => new ChapterOverlayButton(
      ctx.currentChapterTitle,
      ctx.chaptersAvailable,
      ctx.isFullscreenOrFullWindow()
        ? ctx.showChaptersOverlay.value
        : ctx.props.sidebarChaptersOpen,
      ctx.events,
      rootElement,
      controls
    ),
  },
  {
    name: 'ft_ambient_mode',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new BooleanSettingButton({
      value: ctx.ambientMode,
      updateValue: ctx.updateAmbientMode,
      events: ctx.events,
      className: 'ambient-mode-button',
      icon: PlayerIcons.LIGHT_MODE_FILLED,
      getLabel: () => t('Global.Ambient Mode'),
    }, rootElement, controls),
  },
  {
    name: 'ft_music_visualizer',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new BooleanSettingButton({
      value: ctx.musicVisualizer,
      updateValue: ctx.updateMusicVisualizer,
      events: ctx.events,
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
      events: ctx.events,
      className: 'music-mode-button',
      mappedIcon: 'headphones',
      getLabel: () => t('Video.Player.Music Mode'),
    }, rootElement, controls),
  },
  {
    name: 'ft_video_zoom',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new LevelSelection(
      {
        value: ctx.videoZoom,
        updateValue: ctx.updateVideoZoom,
        levels: VIDEO_ZOOM_LEVELS,
        step: VIDEO_ZOOM_STEP,
        defaultLevel: DEFAULT_VIDEO_ZOOM,
        formatLevel: zoom => zoom === DEFAULT_VIDEO_ZOOM ? t('Video.Player.Zoom.Off') : formatVideoZoom(zoom),
        getLabel: () => t('Video.Player.Zoom.Zoom'),
        icon: { path: PlayerIcons.ZOOM_IN_ROUNDED, viewBox: ZOOM_IN_ICON_VIEWBOX },
        className: 'video-zoom',
      },
      ctx.events,
      rootElement,
      controls
    ),
  },
  {
    name: 'ft_volume_boost',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new LevelSelection(
      {
        value: ctx.volumeBoost,
        updateValue: ctx.updateVolumeBoost,
        levels: VOLUME_BOOST_LEVELS,
        step: VOLUME_BOOST_STEP,
        defaultLevel: DEFAULT_VOLUME_BOOST,
        formatLevel: boost => boost === DEFAULT_VOLUME_BOOST
          ? t('Video.Player.Volume Boost.Off')
          : `${Math.round(boost * 100)}%`,
        getLabel: () => t('Video.Player.Volume Boost.Volume Boost'),
        mappedIcon: 'volume-high',
        className: 'volume-boost',
      },
      ctx.events,
      rootElement,
      controls
    ),
  },
  {
    name: 'ft_mono_audio',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new BooleanSettingButton({
      value: ctx.monoAudio,
      updateValue: value => store.commit('setTabMonoAudio', { tabId: ctx.mediaTabId, value }),
      events: ctx.events,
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
      events: ctx.events,
      className: 'lights-off-button',
      mappedIcon: 'moon',
      getLabel: () => {
        const label = t('Settings.Player Settings.Lights Off')
        const shortcut = KeyboardShortcuts.VIDEO_PLAYER.GENERAL.TOGGLE_LIGHTS_OFF
        return shortcut ? addKeyboardShortcutToActionTitle(label, shortcut) : label
      },
    }, rootElement, controls),
  },
  {
    name: 'ft_hide_video',
    registries: ['controls', 'overflow'],
    create: (ctx, rootElement, controls) => new BooleanSettingButton({
      value: ctx.hideVideo,
      updateValue: ctx.updateHideVideo,
      events: ctx.events,
      className: 'hide-video-button',
      // Like the caption toggle, the icon shows whether the video is visible.
      mappedIcon: 'video',
      activeMappedIcon: 'video-slash',
      getLabel: () => {
        const label = t('Video.Player.Hide Video')
        const shortcut = KeyboardShortcuts.VIDEO_PLAYER.GENERAL.TOGGLE_HIDE_VIDEO
        return shortcut ? addKeyboardShortcutToActionTitle(label, shortcut) : label
      },
    }, rootElement, controls),
  },
  {
    name: 'ft_mirror_video',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new BooleanSettingButton({
      value: ctx.mirrorVideo,
      updateValue: value => store.commit('setTabMirrorVideo', { tabId: ctx.mediaTabId, videoId: ctx.mediaKey.value, value }),
      events: ctx.events,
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
      events: ctx.events,
    }, rootElement, controls),
  },
  {
    name: 'ft_skip_silence',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new BooleanSettingButton({
      value: ctx.skipSilence,
      updateValue: ctx.updateSkipSilence,
      events: ctx.events,
      className: 'skip-silence-button',
      icon: PlayerIcons.SKIP_NEXT_FILLED,
      getLabel: () => {
        const baseLabel = t('Settings.Player Settings.Skip Silence')
        const shortcut = KeyboardShortcuts.VIDEO_PLAYER.PLAYBACK.TOGGLE_SKIP_SILENCE
        return shortcut
          ? addKeyboardShortcutToActionTitle(baseLabel, shortcut)
          : baseLabel
      },
    }, rootElement, controls),
  },
  {
    name: 'ft_voice_over_translation',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new VoiceOverTranslationButton(
      ctx.voiceOverTranslation.state,
      ctx.voiceOverTranslation.enabled,
      ctx.voiceOverTranslation.toggle,
      ctx.events,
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
      ctx.events,
      rootElement,
      controls
    ),
  },
  {
    name: 'ft_seek_history',
    registries: ['overflow'],
    create: (ctx, rootElement, controls) => new SeekHistoryMenu(ctx.seekHistory, ctx.seekHistoryChapters, ctx.events, rootElement, controls),
  },
  {
    name: 'ft_ab_repeat',
    registries: ['overflow'],
    create: (_ctx, rootElement, controls) => new AbRepeatControl(rootElement, controls),
  },
  {
    name: 'ft_android_picture_in_picture',
    registries: ['controls', 'overflow'],
    available: isAndroid,
    create: (ctx, rootElement, controls) => new AndroidPictureInPictureButton(ctx.events, rootElement, controls),
  },
  {
    name: 'ft_picture_in_picture',
    registries: ['controls', 'overflow'],
    create: (_ctx, rootElement, controls) => new PictureInPictureButton(rootElement, controls),
  },
  {
    name: 'ft_video_info',
    registries: ['overflow'],
    // Outside full screen and full window, the information is on the page.
    create: (ctx, rootElement, controls) => new VideoInfoButton(ctx.events, rootElement, controls,
      () => ctx.props.shortsPlayer || ctx.isFullscreenOrFullWindow()),
  },
  {
    name: 'ft_lock_controls',
    registries: ['overflow'],
    available: isAndroid,
    create: (ctx, rootElement, controls) => new LockControlsButton(ctx.events, rootElement, controls, ctx.isPlayerFullscreenOrFullWindow),
  },
  {
    name: 'ft_rotate_screen',
    registries: ['controls', 'overflow'],
    available: () => process.env.IS_CAPACITOR,
    create: (ctx, rootElement, controls) => new RotateScreenButton(ctx.events, rootElement, controls, ctx.rotateScreenAvailable),
  },
  copyVideoUrlButton('youtube', false),
  copyVideoUrlButton('youtube', true),
  copyVideoUrlButton('invidious', false),
  copyVideoUrlButton('invidious', true),
  {
    name: 'ft_loop',
    registries: ['contextMenu', 'overflow', 'controls'],
    create: (_ctx, rootElement, controls) => new LoopButton(rootElement, controls),
  },
  sponsorBlockButton('ft_sponsorblock_start', 'sponsorblock-start-button', 'startSponsorBlockSegment',
    PlayerIcons.SPONSORBLOCK_START, 'Video.Player.SponsorBlock.StartSegmentNow', 'start'),
  sponsorBlockButton('ft_sponsorblock_end', 'sponsorblock-end-button', 'endSponsorBlockSegment',
    PlayerIcons.SPONSORBLOCK_STOP, 'Video.Player.SponsorBlock.SetSegmentEndNow', 'end'),
  sponsorBlockButton('ft_sponsorblock_open_menu', 'sponsorblock-open-menu-button', 'toggleSponsorBlockSubmissionMenu',
    PlayerIcons.SPONSORBLOCK_UPLOAD, 'Video.Player.SponsorBlock.OpenSubmissionMenu', 'menu'),
  sponsorBlockButton('ft_sponsorblock_cancel', 'sponsorblock-cancel-button', 'cancelSponsorBlockSegment',
    PlayerIcons.SPONSORBLOCK_CANCEL, 'Video.Player.SponsorBlock.CancelCurrentSegment', 'cancel'),
  sponsorBlockButton('ft_sponsorblock_clear', 'sponsorblock-clear-button', 'clearSponsorBlockSegments',
    PlayerIcons.SPONSORBLOCK_DELETE, 'Video.Player.SponsorBlock.ClearSegments', 'clear'),
  {
    name: 'ft_sponsorblock_highlight',
    registries: ['controls'],
    create: (ctx, rootElement, controls) => new SponsorBlockHighlightButton(ctx.events, rootElement, controls, ctx.getSponsorBlockHighlightState()),
  },
  {
    name: 'ft_playback_adjusted_time',
    registries: ['controls'],
    create: (ctx, rootElement, controls) => new FtPlaybackAdjustedTime(
      () => ctx.showPlaybackRateAdjustedTimestamp.value,
      ctx.events,
      rootElement,
      controls
    ),
  },
  {
    name: 'ft_quick_playback_rate_bar',
    registries: ['controls'],
    create: (_ctx, rootElement, controls) => new QuickPlaybackRateBar(rootElement, controls),
  },
]

/** @type {Record<OwnElementRegistry, typeof shaka.ui.Controls | typeof shaka.ui.OverflowMenu | typeof shaka.ui.ContextMenu>} */
const REGISTRIES = {
  controls: shaka.ui.Controls,
  overflow: shaka.ui.OverflowMenu,
  contextMenu: shaka.ui.ContextMenu,
}

/**
 * Registers {@linkcode OWN_ELEMENTS} with one factory per control, bound to a player's context.
 * @param {OwnElementContext} ctx
 * @param {(registry: typeof shaka.ui.Controls | typeof shaka.ui.OverflowMenu | typeof shaka.ui.ContextMenu, name: string, factory: shaka.extern.IUIElement.Factory) => void} register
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
