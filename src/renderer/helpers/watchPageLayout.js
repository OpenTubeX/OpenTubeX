// @ts-check

/**
 * Where the panels of the watch page go. `start` and `end` are the columns
 * beside the video, on its left and right, or the other way around in
 * right-to-left languages.
 * @typedef {'start' | 'below' | 'end'} WatchPagePlace
 */

/** @typedef {Record<WatchPagePlace, string[]>} WatchPageLayout the panels of each place, from top to bottom */

/** @type {readonly WatchPagePlace[]} In the order in which the editor lists them */
export const WATCH_PAGE_PLACES = Object.freeze(/** @type {WatchPagePlace[]} */ (['start', 'below', 'end']))

/** @type {Readonly<Record<string, { labelKey: string, icon: [string, string] }>>} */
export const WATCH_PAGE_PANELS = Object.freeze({
  description: { labelKey: 'Description.Title', icon: ['fas', 'align-left'] },
  summary: { labelKey: 'Settings.Distraction Free Settings.AI Video Summaries', icon: ['fas', 'robot'] },
  comments: { labelKey: 'Comments.Comments', icon: ['fas', 'comment'] },
  chapters: { labelKey: 'Chapters.Chapters', icon: ['fas', 'list-ol'] },
  sponsorBlock: { labelKey: 'Settings.SponsorBlock Settings.SponsorBlock Settings', icon: ['fas', 'shield-halved'] },
  transcript: { labelKey: 'Video.Transcript.Title', icon: ['fas', 'file-lines'] },
  liveChat: { labelKey: 'Video.Live Chat', icon: ['fas', 'message'] },
  queue: { labelKey: 'Video.Queue', icon: ['fas', 'queue'] },
  playlist: { labelKey: 'Playlist.Playlist', icon: ['fas', 'list'] },
  recommendations: { labelKey: 'Up Next', icon: ['fas', 'circle-play'] },
})

/** @type {Readonly<WatchPageLayout>} */
export const DEFAULT_WATCH_PAGE_LAYOUT = Object.freeze({
  start: [],
  below: ['description', 'summary', 'comments'],
  end: ['chapters', 'sponsorBlock', 'transcript', 'liveChat', 'queue', 'playlist', 'recommendations'],
})

/** @param {Readonly<WatchPageLayout>} layout */
const copyLayout = ({ start, below, end }) => ({ start: [...start], below: [...below], end: [...end] })

/**
 * Every panel has exactly one place. Panels that a saved layout lacks, such as
 * ones added since, go last in their default place, and ones this version
 * doesn't know, which a newer one can sync, are left out.
 * @param {any} layout
 * @returns {WatchPageLayout}
 */
export function normalizeWatchPageLayout(layout) {
  const normalized = copyLayout({ start: [], below: [], end: [] })
  const placed = new Set()
  for (const source of [layout, DEFAULT_WATCH_PAGE_LAYOUT]) {
    for (const place of WATCH_PAGE_PLACES) {
      const panels = source?.[place]
      if (!Array.isArray(panels)) continue
      for (const id of panels) {
        if (typeof id !== 'string' || !Object.hasOwn(WATCH_PAGE_PANELS, id) || placed.has(id)) continue
        placed.add(id)
        normalized[place].push(id)
      }
    }
  }
  // The comments below the video scroll with the page and load more at their
  // end, so nothing after them could be reached.
  if (normalized.below.includes('comments')) {
    normalized.below = [...normalized.below.filter(id => id !== 'comments'), 'comments']
  }
  return normalized
}

/**
 * @param {WatchPageLayout} left
 * @param {Readonly<WatchPageLayout>} right
 */
function isSameLayout(left, right) {
  return WATCH_PAGE_PLACES.every(place => left[place].join() === right[place].join())
}

/** @param {WatchPageLayout} layout */
export function isDefaultWatchPageLayout(layout) {
  return isSameLayout(layout, DEFAULT_WATCH_PAGE_LAYOUT)
}

/**
 * The layout while there is only room for one column beside the video, which
 * then takes the panels of both.
 * @param {WatchPageLayout} layout
 * @returns {WatchPageLayout}
 */
export function mergeWatchPageColumns(layout) {
  if (layout.start.length === 0 || layout.end.length === 0) return layout
  const panels = [...layout.start, ...layout.end]
  return {
    start: [],
    below: layout.below,
    // Up Next is much longer than the other panels, which would start far below the video after it.
    end: [...panels.filter(id => id !== 'recommendations'), ...panels.filter(id => id === 'recommendations')],
  }
}

/** Names a place in the editor's list, which holds the places and their panels */
const PLACE_PREFIX = 'place:'

/**
 * The layout as one list, in which each place is followed by its panels, so
 * that moving a panel through the list also moves it between the places.
 * @param {WatchPageLayout} layout
 * @returns {string[]}
 */
export function watchPageLayoutToList(layout) {
  return WATCH_PAGE_PLACES.flatMap(place => [`${PLACE_PREFIX}${place}`, ...layout[place]])
}

/**
 * @param {string[]} list
 * @returns {WatchPageLayout}
 */
export function watchPageLayoutFromList(list) {
  const layout = copyLayout({ start: [], below: [], end: [] })
  let place = WATCH_PAGE_PLACES[0]
  for (const id of list) {
    if (id.startsWith(PLACE_PREFIX)) place = /** @type {WatchPagePlace} */ (id.slice(PLACE_PREFIX.length))
    else layout[place].push(id)
  }
  return normalizeWatchPageLayout(layout)
}

/**
 * Moves a panel up or down, also across the end of its place into the next one.
 * Positions that the panel can't take, such as above other panels for the
 * comments below the video, are skipped.
 * @param {WatchPageLayout} layout
 * @param {string} id
 * @param {1 | -1} step
 * @returns {WatchPageLayout} the same layout if the panel can't move any further
 */
export function moveWatchPagePanel(layout, id, step) {
  const list = watchPageLayoutToList(layout)
  const rest = list.filter(item => item !== id)
  // The first item is the first place, which stays there.
  for (let index = list.indexOf(id) + step; index > 0 && index <= rest.length; index += step) {
    const moved = watchPageLayoutFromList(rest.toSpliced(index, 0, id))
    if (!isSameLayout(moved, layout)) return moved
  }
  return layout
}

/**
 * The panels that settings hide everywhere. They keep their place for when they show again.
 * @param {Record<string, any>} getters the store's
 * @returns {string[]}
 */
export function getHiddenWatchPagePanels(getters) {
  return Object.entries({
    description: getters.getVideoDescriptionMode === 'hide',
    summary: getters.getAiVideoSummaryMode === 'hide',
    comments: getters.getHideComments,
    chapters: getters.getHideChapters,
    sponsorBlock: !getters.getUseSponsorBlock,
    liveChat: getters.getHideLiveChat && getters.getHideLiveChatReplay,
    recommendations: getters.getHideRecommendedVideos,
  }).filter(([, hidden]) => hidden).map(([id]) => id)
}
