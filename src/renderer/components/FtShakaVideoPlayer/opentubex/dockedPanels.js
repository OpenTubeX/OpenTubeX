// @ts-check

/**
 * @typedef {'chapters' | 'comments' | 'liveChat' | 'metadata' | 'transcript' | 'sponsorBlock' | 'queue' | 'recommendations' | 'playlist'} DockedPanel
 * Panels that the player docks beside the video in fullscreen and full-window
 * mode. The player reports changes with `dock-panel-change` events and accepts
 * the panels to reopen in `startWithDockedPanels`.
 */

/** @typedef {Exclude<DockedPanel, 'chapters'>} PageDockedPanel a panel whose content the page teleports into its dock */

/**
 * @typedef {object} DockedPanelDescriptor
 * @property {string} className prefix of the classes of the panel's dock
 *   (`…Overlay`), the element its content goes into (`…Target`) and the
 *   player while it is open (`…Open`)
 * @property {string} header the header that drags the dock to reorder it
 * @property {string} [anchor] the content below the header that a portrait
 *   sheet keeps at the bottom of the window while it is dragged, for chats
 *   that are read from the bottom. The header must cover it, see
 *   FtMobileSheet's anchorSelector.
 * @property {(t: (key: string) => string) => string} title the panel's name
 * @property {(props: Record<string, any>) => boolean} available whether the
 *   player has content for the panel. An open panel closes when it has none.
 * @property {boolean} [forgetWhenUnavailable] whether the panel also stays
 *   closed when the player next enters fullscreen once it has no content
 */

/**
 * The panels whose content the page provides, in the order of their docks'
 * markup. The comments go straight into their dock, which has no target.
 * @type {Record<PageDockedPanel, DockedPanelDescriptor>}
 */
export const DOCKED_PANELS = {
  metadata: {
    className: 'fullscreenMetadata',
    header: '.fullscreenMetadataHeader',
    title: t => t('Video.Metadata'),
    available: props => !props.externalUrl,
  },
  transcript: {
    className: 'fullscreenTranscript',
    header: '.transcriptHeader',
    title: t => t('Video.Transcript.Title'),
    available: props => props.captions.length > 0,
    forgetWhenUnavailable: true,
  },
  sponsorBlock: {
    className: 'fullscreenSponsorBlock',
    header: '.sponsorBlockHeader',
    title: t => t('Settings.SponsorBlock Settings.SponsorBlock Settings'),
    available: () => true,
  },
  liveChat: {
    className: 'fullscreenLiveChat',
    header: '.liveChatDockHeader',
    anchor: '.fullscreenChat > :not(.liveChatDockHeader)',
    title: t => t('Video.Live Chat'),
    available: props => props.liveChatAvailable,
  },
  comments: {
    className: 'fullscreenComments',
    header: '.fullscreenCommentHeader',
    title: t => t('Comments.Comments'),
    available: props => props.commentsAvailable,
  },
  playlist: {
    className: 'fullscreenPlaylist',
    header: '.playlistDockHeader',
    title: t => t('Playlist.Playlist'),
    available: props => props.watchingPlaylist,
  },
  queue: {
    className: 'fullscreenQueue',
    header: '.queueHeader',
    title: t => t('Video.Queue'),
    available: props => props.queueAvailable,
    forgetWhenUnavailable: true,
  },
  recommendations: {
    className: 'fullscreenRecommendations',
    header: '.recommendationsDockHeader',
    title: t => t('Settings.Fullscreen Actions.Recommended Videos'),
    available: props => props.recommendationsAvailable,
  },
}

/** The chapters dock, whose content the player renders itself. */
export const CHAPTERS_DOCK = {
  overlay: '.chapterOverlay',
  header: '.chapterOverlayHeader',
  title: (/** @type {(key: string) => string} */ t) => t('Chapters.Chapters'),
}

/**
 * The order in which panels reopen when the player enters fullscreen or
 * full-window mode. Chapters only reopen after a video change.
 * @type {DockedPanel[]}
 */
export const DOCKED_PANEL_RESTORE_ORDER = ['chapters', 'comments', 'liveChat', 'metadata', 'transcript', 'sponsorBlock', 'queue', 'recommendations', 'playlist']

/**
 * The order in which panels close when fullscreen and full-window mode end,
 * which is the order of their docks' markup.
 * @type {PageDockedPanel[]}
 */
export const DOCKED_PANEL_CLOSE_ORDER = /** @type {PageDockedPanel[]} */ (Object.keys(DOCKED_PANELS))

/**
 * Remembers which docked panels to reopen the next time the player enters
 * fullscreen or full-window mode.
 * @param {Iterable<DockedPanel>} initial panels that the previous video's player had open
 */
export function createDockedPanelMemory(initial) {
  const pending = new Set(initial)
  return {
    /**
     * @param {DockedPanel} panel
     * @param {boolean} reopen
     */
    set(panel, reopen) {
      if (reopen) pending.add(panel)
      else pending.delete(panel)
    },
    /**
     * Whether to reopen the panel. It is forgotten either way.
     * @param {DockedPanel} panel
     */
    take(panel) {
      return pending.delete(panel)
    },
  }
}
