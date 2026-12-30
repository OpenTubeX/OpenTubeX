import { MUSIC_MEDIA_TYPE } from '../../helpers/player/musicMediaType'

/** The part of the Watch page's state that starts over with each video. */
export function createVideoState() {
  return {
    mobilePanel: null,
    // The video plays while its /next data is still loading
    watchNextPending: false,
    /**
     * Loads the next page of `recommendedVideos`, null after the last one
     * @type {(() => Promise<import('../../helpers/api/local').LocalWatchNextPage>) | null}
     */
    loadNextRecommendations: null,
    recommendationsLoading: false,
    /** @type {string | null} why the next page failed to load */
    recommendationsError: null,
    commentsDisabled: false,
    commentsLoaded: false,
    commentPreviews: [],
    liveChatLoaded: false,
    transcriptLoaded: false,
    /** @type {boolean | null} */
    isLiveDvrEnabled: null,
    isPremiere: false,
    liveChatIsReplay: false,
    liveChatOpen: true,
    shortsLinkedVideo: null,
    shortsPlaybackCompleted: false,
    shortsCompletionBlockedBySeek: false,
    shortsPlaybackAfterSeekSeconds: 0,
    hasAiGeneratedContent: false,
    /** @type {import('../../helpers/api/local').LocalInfoPanel[] | null} */
    infoPanels: null,
    hasPaidPromotion: false,
    paidPromotionDurationMs: 10000,
    liveReminderActive: false,
    liveReminderLoading: false,
    liveReminderNow: Date.now(),
    localFilePlayback: false,
    downloadedPlaybackWithoutMetadata: false,
    downloadedMetadataLoading: false,
    // A preserved title belongs to the previous successful request. It stays visible
    // during a reload, but the current request has to resolve its own metadata
    // before it can be cached.
    hasResolvedVideoTitle: false,
    videoSummary: [],
    videoMetadataHistory: null,
    /**
     * The creator's title and description, and YouTube's translation of them,
     * when the local API resolved them. The metadata history keeps the originals
     * whichever of them the page shows. The description is plain text, the HTML
     * ones are how the page renders the original and the translation.
     * @type {{ title: string, description: string, descriptionHtml: string, localizedTitle: string, localizedDescriptionHtml: string } | null}
     */
    videoMetadataTexts: null,
    /** The spoken language of the video, when YouTube tells it */
    originalVideoLanguage: null,
    videoCategory: '',
    videoTags: [],
    /** @type {import('../../helpers/video-games').LocalVideoGame[]} */
    videoGames: [],
    /** @type {import('../../helpers/video-description-sections').VideoDescriptionSection[]} */
    videoDescriptionSections: [],
    /** @type {import('../../helpers/video-music').VideoMusicTrack[]} */
    videoMusicTracks: [],
    videoPopularity: [],
    channelVerified: false,
    channelVerifiedArtist: false,
    channelCollaborators: [],
    channelSubscriptionCount: null,
    videoAnnotations: [],
    /**
     * Which engine provided the streams that are currently loaded.
     * @type {'built-in' | 'yt-dlp'}
     */
    activePlaybackEngine: 'built-in',
    /** @type {string | null} the yt-dlp version that extracted the current streams */
    activePlaybackEngineVersion: null,
    /**
     * The online streams stay cached while a downloaded file is selected so
     * changing playback sources does not have to reload the watch page.
     * @type {(import('../../helpers/player/playbackSource').PlaybackSource & {
     *   activeFormat: 'dash' | 'audio' | 'legacy',
     *   hasBeenLoaded: boolean
     * }) | null}
     */
    onlinePlaybackSource: null,
    localPlaybackDownloadId: null,
    localPlaybackFilePath: null,
    // Kept with the source, since clearing the download from the list keeps its file playing
    localPlaybackIsSection: false,
    localPlaybackSectionStart: 0,
    // The section's own length, which digital wellbeing limits count
    localPlaybackSectionSeconds: null,
    sabrPlaybackLoaded: false,
    /**
     * The built-in streams, kept while yt-dlp's play so it can fall back to them.
     * @type {import('../../helpers/player/playbackSource').PlaybackSource | null}
     */
    builtInPlaybackSource: null,
    // yt-dlp is a separate process that takes a while to extract the streams. The
    // metadata is already there at that point, so the rest of the page is shown
    // immediately and only the player waits behind a thumbnail placeholder.
    ytDlpStreamsPending: false,
    vrStreamsPending: false,
    captionTranslations: [],
    currentTime: 0,
    showSidebarChapters: false,
    videoChapterThumbnails: [],
    /** @type {number | null} */
    loudnessDb: null,
    /** @type {Record<string, number>} */
    audioFormatLoudnessDb: {},
    /** @type {'age' | 'members' | null} */
    restrictedPlaybackError: null,
    /**
     * Whether the video has a members-only badge, or null until the metadata
     * that would show it has loaded
     * @type {boolean | null}
     */
    isMembersOnlyVideo: null,
    /** @type {'private' | 'drm' | 'paid' | null} */
    nonRetryablePlaybackError: null,
    /**
     * Why only the trailer plays, when YouTube sends it in place of a paid video
     * @type {string | null}
     */
    paidTrailerMessage: null,
    skipUnavailablePlaylistVideo: false,
    /** @type {(typeof MUSIC_MEDIA_TYPE)[keyof typeof MUSIC_MEDIA_TYPE]} */
    musicMediaType: MUSIC_MEDIA_TYPE.UNKNOWN,
    /** @type {(() => Promise<import('youtubei.js').YT.VideoInfo | null>) | null} */
    refreshVisionOsStreams: null,
    visionOsStreamsRefreshPending: false,
    /** @type {(() => Promise<import('youtubei.js').Misc.Format[]>) | null} */
    loadWebLegacyFormats: null,
    /** @type {import('../../helpers/api/local').WebAudio | null} */
    webAudio: null,
    /**
     * The track picked from `webAudio` while its streams load
     * @type {import('../../helpers/player/defaultAudioTrack').PickedAudioTrack | null}
     */
    pendingWebAudioTrack: null,
    // Null until the new player reports its ready state, so the manual save actions
    // can't persist the previous video's values.
    /** @type {boolean | null} */
    playbackRateAdjustable: null,
    /** @type {string|null} the language to save for the playing audio track, also null without a choice */
    currentAudioTrack: null,
    /** Whether the player has reported `currentAudioTrack` */
    audioTrackReported: false,
    /** @type {boolean|null} */
    currentSubtitlesState: null,
    /** @type {number|null} */
    currentVolume: null,
    /** @type {number|null} also null while the player offers no volume boost */
    currentVolumeBoost: null,
    ipBlockDetectedInCurrentChain: false,
  }
}
