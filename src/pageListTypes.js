import { NAVIGATION_ITEM_DEFINITIONS } from './navigationItems.js'

/** The video view types, in the order their selects list them. */
export const VIEW_TYPE_VALUES = Object.freeze(['grid', 'fullWidth', 'list'])

/**
 * The pages that can replace the global video view type, by navigation item
 * id, with the setting that holds their own. An empty setting follows the
 * global one. Channels and Stats list no videos, so they have none.
 */
export const PAGE_LIST_TYPE_SETTINGS = Object.freeze({
  home: 'homeListType',
  subscriptions: 'subscriptionsListType',
  userplaylists: 'userPlaylistsListType',
  history: 'historyListType',
  trending: 'trendingListType',
  popular: 'popularListType',
  twitch: 'twitchListType',
  search: 'searchListType',
})

/**
 * The pages with their own video view type setting, in navigation order, with
 * the label and icon that the navigation shows for them.
 * @type {readonly Readonly<{ id: string, labelKey: string, icon: string[], settingId: string }>[]}
 */
export const LIST_TYPE_PAGES = Object.freeze([
  ...NAVIGATION_ITEM_DEFINITIONS,
  { id: 'search', labelKey: 'Search Bar.Search', icon: ['fas', 'magnifying-glass'] },
]
  .filter(page => Object.hasOwn(PAGE_LIST_TYPE_SETTINGS, page.id))
  .map(page => Object.freeze({ id: page.id, labelKey: page.labelKey, icon: page.icon, settingId: PAGE_LIST_TYPE_SETTINGS[page.id] })))

/**
 * The setting that holds the video view type of the page at a route path,
 * or null if the page always follows the global one.
 * @param {unknown} path
 * @returns {string | null}
 */
export function getPageListTypeSetting(path) {
  if (typeof path !== 'string') return null
  // '/' shows Subscriptions until startup replaces it with the landing page.
  const page = path === '/' ? 'subscriptions' : path.split('/')[1].toLowerCase()
  return Object.hasOwn(PAGE_LIST_TYPE_SETTINGS, page) ? PAGE_LIST_TYPE_SETTINGS[page] : null
}

/**
 * The video view type that the page at a route path shows.
 * @param {Record<string, unknown>} settings
 * @param {unknown} path
 * @returns {'grid' | 'fullWidth' | 'list'}
 */
export function resolvePageListType(settings, path) {
  const settingId = getPageListTypeSetting(path)
  const own = settingId === null ? '' : settings[settingId]
  return VIEW_TYPE_VALUES.includes(own) ? own : settings.listType
}
