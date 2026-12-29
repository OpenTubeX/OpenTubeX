// @ts-check
/**
 * What a list tells about its entries. Everything is optional, and the defaults
 * are those of a list of search results or recommendations.
 *
 * @typedef {object} ItemContext
 * @property {'history' | 'subscriptions' | 'search' | 'channel' | 'playlist' | 'home' | 'other'} [page]
 * @property {boolean} [incognito] nothing in the list may leave traces
 * @property {string} [tabId] whose page shows the list, by default the tab on screen
 * @property {string} [dataType] the type of entries that name none
 * @property {boolean} [channelsHidden] whether the channel filter applies, by default yes
 * @property {string} [ownChannel] a channel whose page this is, by its key, which the channel filter leaves alone here
 * @property {boolean} [videosHidden] whether the hidden videos apply, by default where the channel filter does
 * @property {boolean} [hideUpcomingPremieres] whether that setting applies, by default yes
 * @property {boolean} [forbiddenTitles] whether forbidden texts apply, by default yes
 * @property {boolean} [membersOnly] whether to leave out members-only videos the user cannot play, by default yes
 * @property {boolean} [shorts] shows portrait cards, unless the Shorts player is off
 * @property {boolean} [canHideVideo] offers to hide a video from lists
 * @property {boolean} [subscribedBadges]
 * @property {boolean} [platformBadges] for lists that mix YouTube with other sites
 * @property {'videos' | 'shorts' | 'live' | 'posts'} [feedType] of a subscription feed, which can leave it out for a channel
 * @property {boolean} [newFeed] the feed that lists only new entries
 * @property {Record<string, any>} [overrides] fields that every entry gets
 * @property {(entry: any) => Record<string, any> | null} [overridesFor] fields of one entry
 * @property {PlaylistContext} [playlist] the playlist that lists the videos
 * @property {boolean} [lastViewedPlaylist] opens videos with the playlist they were watched in, like the history
 * @property {boolean} [numbered]
 * @property {string} [searchQuery] a search that opened playlists start with
 * @property {(items: any[], seen: boolean) => void} [setSeen]
 * @property {boolean} [seenActions] whether entries of subscription feeds can be marked as seen, by default yes
 * @property {boolean} [category] whether live streams name their category, by default yes
 * @property {string | null} [avatar] of the only channel the list has
 * @property {boolean} [playlistsPage] the page of the user's playlists, which pins and groups them
 * @property {boolean} [singlePost] a post on its own page
 * @property {boolean} [embeddedPost] the original post inside one that shares it
 * @property {(entry: any) => any[]} [rowMenu] entries of the list that lead the menu
 *
 * @typedef {object} PlaylistContext
 * @property {string} id
 * @property {'user' | ''} type
 * @property {string} [sortOrder]
 * @property {boolean} [canReorder]
 * @property {boolean} [canRemove]
 * @property {boolean} [rowActions] whether the menu that a mouse opens has the actions of the row, which has no button for them
 * @property {(entry: any, to: 'up' | 'down' | 'top' | 'bottom') => void} [move]
 * @property {(entry: any) => void} [remove]
 */

export {}
