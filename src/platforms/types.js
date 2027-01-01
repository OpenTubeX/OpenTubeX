// @ts-check

/**
 * The shapes every platform module in this directory returns. Platform modules
 * are pure: they get a fetch function, so the app can route requests through
 * its proxy or the native HTTP client, and tests can answer them.
 *
 * @typedef {(url: string, init: RequestInit) => Promise<Response>} PlatformFetch
 *
 * @typedef {{
 *   platform: string,
 *   id: string,
 *   name: string,
 *   url: string,
 *   avatar?: string,
 *   banner?: string,
 *   description?: string,
 *   followerCount?: number
 * }} PlatformChannel `id` identifies the channel for following and routing and
 * stays the same when the channel is renamed where the platform allows that.
 * `url` is the channel's web page.
 *
 * @typedef {{
 *   platform: string,
 *   id: string,
 *   url: string,
 *   title: string,
 *   author: string,
 *   channelId: string,
 *   authorAvatar?: string,
 *   thumbnail: string,
 *   published: number | null,
 *   duration?: number,
 *   viewCount?: number,
 *   startedAt?: number,
 *   isLive?: true,
 *   isUpcoming?: true,
 *   isUpload?: true,
 *   isAudio?: true,
 *   archiveId?: string,
 *   chapters?: PlatformChapter[],
 *   mutedSeconds?: number,
 *   expires?: number,
 *   previewStrip?: string,
 *   category?: string,
 *   categoryId?: string,
 *   collaborators?: PlatformCollaborator[],
 *   collaborationViewerCount?: number,
 *   isNew?: boolean,
 *   subscriptionHiddenVideoCount?: number
 * }} PlatformItem A video, track, clip or live stream. `url` is the page that
 * yt-dlp plays. `channelId` is the `id` of its PlatformChannel, or empty when
 * unknown. `authorAvatar` is the channel's avatar, where the response that
 * lists the item includes it. `published` is in milliseconds, `duration` in seconds.
 * `startedAt` is when the live stream that a video records started, in
 * milliseconds, where the video was published later. `isUpload` marks videos
 * of a live streaming platform that don't record a whole stream, where known.
 * `chapters` are in order, and only listed when there are several.
 * `mutedSeconds` is how much of it is muted, `expires` when the platform
 * deletes it, in milliseconds. `previewStrip` is an image of 16:9 frames
 * from across the video, stacked from top to bottom. `category` is the game or
 * topic it belongs to, and `categoryId` the `id` of that PlatformCategory, where known.
 * `collaborators` are the other channels a live stream streams together with,
 * in the platform's order, and `collaborationViewerCount` counts the viewers
 * of all of them together. `subscriptionHiddenVideoCount` is how many others
 * the limit of the channel hides from the feed.
 *
 * @typedef {{ id: string, name: string, url: string, avatar?: string, viewerCount?: number }} PlatformCollaborator
 * A channel that streams together with another one. `viewerCount` is left out
 * for channels that take part without their own stream.
 *
 * @typedef {{ title: string, startSeconds: number, image?: string }} PlatformChapter
 * A part of a video, like the game a stream played then. `image` is portrait box art.
 *
 * @typedef {{
 *   platform: string,
 *   id: string,
 *   url: string,
 *   title: string,
 *   author: string,
 *   channelId: string,
 *   authorAvatar?: string,
 *   thumbnail: string,
 *   itemCount?: number
 * }} PlatformPlaylist `authorAvatar` as for PlatformItem
 *
 * @typedef {{
 *   platform: string,
 *   id: string,
 *   name: string,
 *   url: string,
 *   thumbnail: string,
 *   viewerCount?: number,
 *   followerCount?: number,
 *   description?: string,
 *   tags?: string[]
 * }} PlatformCategory A game or topic that live streams belong to.
 * `thumbnail` is portrait box art. `viewerCount` counts the viewers of its live streams.
 * Lists leave out `followerCount`, `description` and `tags`, which only its own page loads.
 *
 * @typedef {'live' | 'videos' | 'clips'} PlatformCategoryTab
 * @typedef {'viewers' | 'viewers_ascending' | 'started' | 'relevance' | 'published' | 'views' | 'top_day' | 'top_week' | 'top_month' | 'top_all'} PlatformCategorySort
 * @typedef {'archive' | 'highlight' | 'upload'} PlatformVideoType
 * @typedef {{ sort?: PlatformCategorySort, type?: PlatformVideoType, languages?: string[], tags?: string[] }} PlatformFilters
 * `languages` holds codes from `filterLanguages`. Items match any of the
 * languages and every tag. Without a `type`, videos of every type match.
 * @typedef {{ sorts: PlatformCategorySort[], defaultSort: PlatformCategorySort, types?: PlatformVideoType[], tags?: true }} PlatformFilterOptions
 * The orders and video types a list takes, and whether tags filter it.
 *
 * @typedef {'videos' | 'tracks' | 'clips' | 'playlists'} PlatformChannelTab
 * @typedef {'videos' | 'tracks' | 'channels' | 'playlists' | 'categories'} PlatformSearchType
 *
 * @typedef {{ kind: 'item', item: PlatformItem } | { kind: 'channel', channel: PlatformChannel } | { kind: 'playlist', playlist: PlatformPlaylist } | { kind: 'category', category: PlatformCategory }} PlatformResult
 * @typedef {PlatformResult
 *   | { kind: 'youtube', data: Record<string, any>, local?: boolean }
 *   | { kind: 'podcast', podcast: import('../renderer/helpers/podcasts.js').PodcastSearchResult }
 *   | { kind: 'item', item: import('../renderer/helpers/rssFeeds.js').RssFeedItem & { platform?: undefined, feedAvatar?: string } }} MixedSearchResult
 * A result of a search of all platforms, which finds YouTube's results and
 * podcasts, and items of RSS feeds, besides those of the platforms. `local`
 * tells that YouTube's own API found it.
 * @typedef {'relevance' | 'popularity' | 'date'} PlatformSearchSort
 * @typedef {'today' | 'week' | 'month' | 'year'} PlatformSearchTime
 * @typedef {{ sorts?: readonly PlatformSearchSort[], times?: true, durations?: readonly string[] }} PlatformSearchFilters
 * The orders a search takes, whether it filters by upload date, and the lengths
 * it filters by, see `searchDurationMinutes`.
 * @typedef {{ server?: string, sort?: string, time?: string, duration?: string }} PlatformSearchOptions
 * `server` is the server that searches, for platforms whose users can choose
 * it. The others are the filters, and empty or missing for none.
 * @typedef {{ results: PlatformResult[], continuation: string | null, isPartial?: true }} PlatformPage
 * `continuation` loads the next page, null at the end. `isPartial` tells that
 * the platform can have more items than it lists.
 *
 * @typedef {{
 *   id: string,
 *   name: string,
 *   liveStreams: boolean,
 *   liveNotifications?: true,
 *   channelTabs: readonly PlatformChannelTab[],
 *   searchTypes: readonly PlatformSearchType[],
 *   searchFilters?: Partial<Record<PlatformSearchType, PlatformSearchFilters>>,
 *   feedClips?: true,
 *   domains?: readonly string[],
 *   heavyChannels?: true,
 *   sessionFetch?: true,
 *   browserCheck?: true,
 *   ytDlpImpersonate?: string,
 *   caseInsensitiveIds?: true
 * }} PlatformMetadata What `routes.js` knows about a platform without its module.
 * - `liveStreams` tells whether its channels stream live.
 * - `searchTypes` are the results it searches for, the default first, and
 *   `searchFilters` the filters it takes for them.
 * - `liveNotifications` tells that the app checks its followed channels for
 *   live streams and announces them, see `platformLiveStreams.js`.
 * - `feedClips` tells that `getFeed` loads clips for the subscription feed.
 * - `domains` are the domains of its site, with their subdomains.
 * - `heavyChannels` marks platforms whose channels load as whole web pages,
 *   which lists don't load just for the avatars of their items' channels.
 * - `sessionFetch` loads its pages outside the renderer in the native apps,
 *   in a session that keeps the cookie of its Cloudflare front, which the
 *   app's pages can't keep as a third-party cookie, and the stateless native
 *   HTTP client of the mobile apps doesn't keep either. The main process and
 *   the mobile helpers only load Rumble's pages that way.
 * - `browserCheck` tells that users can pass the browser check it asks for,
 *   a PlatformBrowserCheckError, in a browser of the native apps.
 * - `ytDlpImpersonate` is the browser that yt-dlp impersonates for its media.
 * - `caseInsensitiveIds` tells that it finds channels regardless of the case of their IDs.
 *
 * @typedef {PlatformMetadata & {
 *   searchOptions?: (getters: Record<string, any>) => PlatformSearchOptions,
 *   parseChannelUrl: (url: string) => string | null,
 *   getChannel: (fetch: PlatformFetch, id: string, signal?: AbortSignal) => Promise<PlatformChannel | null>,
 *   getChannelPage: (fetch: PlatformFetch, channel: PlatformChannel, tab: PlatformChannelTab, continuation: string | null, signal?: AbortSignal) => Promise<PlatformPage>,
 *   getChannelWithPage: (fetch: PlatformFetch, id: string, tab: PlatformChannelTab, signal?: AbortSignal) => Promise<{ channel: PlatformChannel, page: Promise<PlatformPage> } | null>,
 *   getLatestItems: (fetch: PlatformFetch, channel: PlatformChannel, signal?: AbortSignal) => Promise<PlatformItem[]>,
 *   search: (fetch: PlatformFetch, query: string, type: PlatformSearchType, continuation: string | null, signal?: AbortSignal, options?: PlatformSearchOptions) => Promise<PlatformPage>,
 *   getPlaylist: (fetch: PlatformFetch, id: string, continuation: string | null, signal?: AbortSignal) => Promise<{ playlist: PlatformPlaylist | null, page: PlatformPage }>,
 *   getFeed?: (fetch: PlatformFetch, channels: PlatformChannel[], signal?: AbortSignal) => Promise<{ channels: PlatformChannel[], items: PlatformItem[], clips: PlatformItem[], failed?: Map<string, unknown>, failedClips?: string[] }>,
 *   getCategory?: (fetch: PlatformFetch, id: string, tab: PlatformCategoryTab, filters?: PlatformFilters, continuation?: string | null, signal?: AbortSignal) => Promise<{ category: PlatformCategory, items: PlatformItem[], continuation: string | null } | null>,
 *   categoryTabs?: Partial<Record<PlatformCategoryTab, PlatformFilterOptions>>,
 *   getTopCategories?: (fetch: PlatformFetch, signal?: AbortSignal) => Promise<PlatformCategory[]>,
 *   getLiveStreams?: (fetch: PlatformFetch, filters?: PlatformFilters, continuation?: string | null, signal?: AbortSignal) => Promise<{ items: PlatformItem[], continuation: string | null }>,
 *   liveStreamFilters?: PlatformFilterOptions,
 *   filterLanguages?: string[],
 *   searchStreamTags?: (fetch: PlatformFetch, query: string, signal?: AbortSignal) => Promise<string[]>
 * }} Platform
 * - `searchOptions` reads the options of its searches from the store's getters.
 * - `parseChannelUrl` returns the ID of the channel a page belongs to, for
 *   pages of the channel itself, not for its videos, or null.
 * - `getChannel` takes an ID from `parseChannelUrl` or from an earlier
 *   PlatformChannel, and returns null for unknown channels.
 * - `getChannelWithPage` loads a channel and the first page of a tab for the
 *   channel's page, from one response or with the page loading alongside the
 *   channel where its ID allows that. It returns null for unknown channels.
 * - `getLatestItems` returns the newest uploads for the subscription feed,
 *   newest first, a page of them, and the live stream first where the platform has one.
 * - `getFeed`, where a platform has it, loads the feed of many channels in a
 *   few requests, with their current details, instead of `getLatestItems`.
 *   `failed` has the errors of channels whose items didn't load, by ID, and
 *   `failedClips` lists the IDs of the others whose clips didn't.
 * - `getCategory`, where a platform has categories, loads one by the `id` of
 *   a PlatformCategory with a page of the items of one of its
 *   `categoryTabs`, or returns null for unknown categories.
 * - `getTopCategories`, where a platform has it, loads its most watched
 *   categories, and `getLiveStreams` a page of live streams of every
 *   category, for its own page.
 * - Later pages of lists can repeat items that moved between the requests.
 * - Lists come in their `defaultSort` unless `filters` name another of their
 *   `sorts`, and only items matching `filters` come. `filterLanguages` lists
 *   the languages they filter by, and `searchStreamTags` suggests tags for
 *   lists with `tags`.
 */

export {}
