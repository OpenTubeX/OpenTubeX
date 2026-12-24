import { YTNodes } from 'youtubei.js'

/**
 * The channel's own playlists on its Playlists tab. In YouTube's list layout,
 * channels with saved or other kinds of playlists show them in categories, for
 * example https://www.youtube.com/channel/UCez-2shYlHQY3LfILBuDYqQ. The grid
 * layout that YouTube also serves has no categories.
 * @param {import('youtubei.js').YT.Channel} playlistsTab
 * @returns {Promise<import('youtubei.js').YT.Channel>}
 */
export async function selectCreatedChannelPlaylists(playlistsTab) {
  const content = playlistsTab.current_tab?.content
  if (!content?.is(YTNodes.SectionList) || playlistsTab.content_type_filters.length < 2) return playlistsTab
  const created = content.sub_menu?.as(YTNodes.ChannelSubMenu).content_type_sub_menu_items.find(contentType => (
    new URL(`https://youtube.com/${contentType.endpoint.metadata.url}`).searchParams.get('view') === '1'
  ))
  return created ? playlistsTab.applyContentTypeFilter(created.title) : playlistsTab
}

/**
 * The sort orders of a channel's Playlists tab, newest first: a menu in the
 * list layout, chips in the grid layout.
 * @param {import('youtubei.js').YT.Channel} playlistsTab
 * @returns {string[]}
 */
export function getChannelPlaylistSortFilters(playlistsTab) {
  return playlistsTab.sort_filters.length > 0 ? playlistsTab.sort_filters : playlistsTab.filters
}

/**
 * @param {import('youtubei.js').YT.Channel} playlistsTab
 * @param {string} sortFilter one of {@link getChannelPlaylistSortFilters}
 */
export function sortChannelPlaylists(playlistsTab, sortFilter) {
  return playlistsTab.sort_filters.length > 0 ? playlistsTab.applySort(sortFilter) : playlistsTab.applyFilter(sortFilter)
}
