// @ts-check
// What the settings remove from lists or cover, for every kind of entry.
import store from '../../renderer/store/index'
import { isOnAiSlopList } from '../../renderer/helpers/aiSlopList'
import { feedItemRevealKey, revealedBlockedItems } from '../../renderer/helpers/blockedItems.js'
import { isExternalMediaHidden } from '../../renderer/helpers/externalMediaHistory'
import { getHiddenPlatformChannelName } from '../../renderer/helpers/hiddenPlatformChannels.js'
import { isVideoHiddenByPreferences } from '../../renderer/helpers/subscriptionFilters'
import { containsForbiddenText } from '../../forbiddenText'
import { getPlatformChannelKey } from '../../platforms/routes.js'

/** @typedef {import('./context.js').ItemContext} ItemContext */

/** @type {Set<string>} */
const NONE = new Set()

/**
 * @param {any} data
 * @param {ItemContext} context
 * @returns {{ type: string, entry: any }}
 */
export function unwrapEntry(data, context) {
  if (data.kind === 'youtube') return { type: data.data.type ?? 'video', entry: data.data }
  if (data.kind && data[data.kind]) return { type: data.kind === 'item' ? 'media' : `platform-${data.kind}`, entry: data[data.kind] }
  // The user's playlists name no type.
  return { type: data.type ?? context.dataType ?? (data.playlistName === undefined ? 'video' : 'playlist'), entry: data }
}

/**
 * @param {string} type
 * @param {any} entry
 * @param {{ channels: Set<string>, videos: Set<string>, texts: string[], others: boolean, context: ItemContext }} filters
 *   `others` adds the filters that always remove entries
 */
function matches(type, entry, { channels, videos, texts, others, context }) {
  const { getters } = store
  switch (type) {
    case 'video':
    case 'shortVideo':
      return isVideoHiddenByPreferences(entry, {
        hideLiveStreams: others && getters.getHideLiveStreams,
        hideUpcomingPremieres: others && context.hideUpcomingPremieres !== false && getters.getHideUpcomingPremieres,
        hiddenChannelNames: channels,
        hiddenVideoIds: videos,
        aiSlopChannels: others && context.channelsHidden !== false ? getters.getAiSlopBlockedChannels : NONE,
        forbiddenTitles: texts,
        membersOnlyChannelIds: others && context.membersOnly !== false ? getters.getMembersOnlyChannelIdSet : null,
      })
    case 'channel':
      return [entry.id, entry.name, entry.author, entry.authorId].some(name => name != null && channels.has(name)) ||
        (others && context.channelsHidden !== false && isOnAiSlopList(getters.getAiSlopBlockedChannels, { authorId: entry.id ?? entry.authorId })) ||
        containsForbiddenText([entry.name], texts)
    case 'playlist':
      return containsForbiddenText([entry.title, entry.channelName], texts) ||
        [entry.channelId, entry.channelName, entry.author, entry.authorId].some(name => name != null && channels.has(name))
    case 'community':
      return !others && containsForbiddenText([entry.author], texts)
    case 'media':
      if (isExternalMediaHidden(entry, videos)) return true
      // falls through
    case 'platform-channel':
    case 'platform-playlist':
    case 'platform-category':
    case 'platform-podcast':
      return containsForbiddenText([entry.title, entry.name, entry.author], texts) || (!isOfOwnChannel(type, entry, context) && platformChannelsOf(type, entry)
        .some(id => channels.has(getHiddenPlatformChannelName({ platform: entry.platform, id }))))
    default:
      return false
  }
}

/** @param {string} type @param {any} entry @returns {string | undefined} */
const platformChannelOf = (type, entry) => type === 'platform-channel' ? entry.id : entry.channelId

/**
 * Also when it streamed with a hidden collaborator. Items on their channel's page can leave out the channel.
 * @param {string} type @param {any} entry @param {ItemContext} context
 */
function isOfOwnChannel(type, entry, context) {
  if (context.ownChannel === undefined) return false
  const id = platformChannelOf(type, entry)
  return !id || getPlatformChannelKey({ platform: entry.platform, id }) === context.ownChannel
}

/** @param {string} type @param {any} entry @returns {string[]} */
function platformChannelsOf(type, entry) {
  if (!entry.platform || type === 'platform-category') return []
  const own = platformChannelOf(type, entry)
  return [...(own ? [own] : []), ...(entry.collaborators ?? []).map((/** @type {{ id: string }} */ channel) => channel.id)]
}

/** @param {ItemContext} context */
function blockLists(context) {
  const { getters } = store
  const useChannels = context.channelsHidden !== false
  return {
    channels: useChannels ? getters.getActiveChannelsHiddenNames : NONE,
    videos: context.videosHidden ?? useChannels ? getters.getActiveVideosHiddenIds : NONE,
    texts: context.forbiddenTitles === false ? [] : getters.getActiveForbiddenTitles,
  }
}

/**
 * Whether a list leaves the entry out.
 * @param {any} data
 * @param {ItemContext} context
 */
export function isHiddenEntry(data, context) {
  const { type, entry } = unwrapEntry(data, context)
  // Blocked entries stay, covered, while the setting blurs them.
  const lists = store.getters.getBlurBlockedItemsActive ? { channels: NONE, videos: NONE, texts: [] } : blockLists(context)
  return matches(type, entry, { ...lists, others: true, context })
}

/** @param {any} data @param {ItemContext} context */
function revealKey(data, context) {
  const { type, entry } = unwrapEntry(data, context)
  if (type === 'media') return feedItemRevealKey(entry)
  return entry.videoId ?? entry.playlistId ?? entry.postId ?? entry.id ?? entry.authorId ?? entry.url ?? null
}

/**
 * Whether a list covers the entry until the user reveals it.
 * @param {any} data
 * @param {ItemContext} context
 */
export function isBlockedEntry(data, context) {
  if (!store.getters.getBlurBlockedItemsActive) return false
  const { type, entry } = unwrapEntry(data, context)
  return matches(type, entry, { ...blockLists(context), others: false, context }) && !revealedBlockedItems.has(revealKey(data, context))
}

/** @param {any} data @param {ItemContext} context */
export function revealEntry(data, context) {
  const key = revealKey(data, context)
  if (key !== null) revealedBlockedItems.add(key)
}
