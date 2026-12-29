// @ts-check
// The main destinations and what the user pinned to them.
import { effectScope, toRaw } from 'vue'
import { usePinnedNavigation } from '../../renderer/composables/usePinnedNavigation'
import { useSubscriptionsHoldRefresh } from '../../renderer/composables/useSubscriptionsHoldRefresh'
import { youtubeImageUrlToInvidious } from '../../renderer/helpers/api/invidious-image-url'
import { sortSubscribedChannels } from '../../renderer/helpers/subscription-groups'
import i18n from '../../renderer/i18n/index'
import store from '../../renderer/store/index'
import { filterAvailableNavigationItems } from '../../navigationAvailability'
import { moveItemToRenderedOrder } from '../../orderedItems'
import { NAVIGATION_ITEM_DEFINITIONS } from '../../navigationItems'
import { buildRoute, iconName } from './app.js'

/** @type {Map<string, { labelKey: string, icon: string[] }>} */
const DEFINITIONS = new Map(NAVIGATION_ITEM_DEFINITIONS.map((/** @type {any} */ item) => [item.id, item]))
/** Subscribed channels that the rail shows at once, see `shell.channels` */
const CHANNEL_PAGE = 100

/** @type {ReturnType<typeof usePinnedNavigation> | null} */
let pinned = null

function getPinned() {
  // Computed values of a scope that lives as long as the core.
  pinned ??= /** @type {any} */ (effectScope(true).run(() => usePinnedNavigation()))
  return /** @type {ReturnType<typeof usePinnedNavigation>} */ (pinned)
}

/** @param {{ path: string, query?: any }} route */
const toRoute = route => buildRoute(route.path, route.query)

/** @param {any} channel */
function channelThumbnail(channel) {
  const thumbnail = channel.thumbnail?.replace(/=s\d+/, '=s88')
  return store.getters.getBackendPreference === 'invidious'
    ? youtubeImageUrlToInvidious(thumbnail, store.getters.getCurrentInvidiousInstanceUrl)
    : thumbnail ?? null
}

/** The subscribed channels below the pins, in the order of the channels page. */
function railChannels() {
  const { getters } = store
  if (getters.getHideActiveSubscriptions) return []
  const pinnedIds = new Set(getters.getPinnedChannels.map((/** @type {any} */ channel) => channel.id))
  return sortSubscribedChannels(
    [...toRaw(getters.getActiveProfile.subscriptions)],
    getters.getSubscribedChannelsSortBy,
    getters.getSubscribedChannelsCustomOrderList,
    new Intl.Collator([i18n.global.locale.value, 'en'], { sensitivity: 'base', numeric: true })
  ).filter((/** @type {any} */ channel) => !pinnedIds.has(channel.id))
}

/** The main pages that the backend, history and features in use can fill, in the user's order. */
export function availableNavigationItems() {
  const { getters } = store
  return filterAvailableNavigationItems(getters.getNavigationItems, getters.getNavigationAvailability).flatMap(id => {
    const item = DEFINITIONS.get(id)
    return item ? [{ id, labelKey: item.labelKey, icon: iconName(item.icon) }] : []
  })
}

export const navigationSlices = {
  'shell.navigation': () => {
    const { pinnedPlaylists, pinnedPlaylistThumbnail, pinnedSubscriptionGroups, pinnedChannels } = getPinned()
    const { getters } = store
    return {
      landingPage: `/${getters.getLandingPage}`,
      items: availableNavigationItems(),
      playlists: pinnedPlaylists.value.map(playlist => ({
        id: playlist._id, name: playlist.playlistName, route: toRoute(playlist.route), image: pinnedPlaylistThumbnail(playlist), icon: 'list',
      })),
      groups: pinnedSubscriptionGroups.value.map((/** @type {any} */ group) => ({
        id: group.id,
        name: group.name,
        route: toRoute(group.route),
        icon: iconName(group.icon),
        emoji: group.icon?.type === 'emoji' ? group.icon.value : null,
        image: group.icon?.type === 'image' ? group.icon.value : null,
        selected: group.id === getters.getActiveSubscriptionGroupId,
      })),
      channels: getters.getDisableChannelLinks && getters.getTvLayout
        ? []
        : pinnedChannels.value.map((/** @type {any} */ channel) => ({
            id: channel.id, name: channel.name, route: toRoute(channel.route), image: channel.thumbnail ?? null, icon: 'circle-user',
          })),
    }
  },
  /** @param {{ count?: number }} input the first subscribed channels, for the rail of wide windows */
  'shell.channels': ({ count = CHANNEL_PAGE }) => {
    const channels = railChannels()
    return {
      total: channels.length,
      channels: channels.slice(0, count).map((/** @type {any} */ channel) => ({
        id: channel.id, name: channel.name, route: `/channel/${channel.id}`, image: channelThumbnail(channel), icon: 'circle-user',
      })),
    }
  },
}

/** @type {ReturnType<typeof useSubscriptionsHoldRefresh> | null} */
let holdRefresh = null

function getHoldRefresh() {
  holdRefresh ??= /** @type {any} */ (effectScope(true).run(() => useSubscriptionsHoldRefresh()))
  return /** @type {ReturnType<typeof useSubscriptionsHoldRefresh>} */ (holdRefresh)
}

export const navigationApi = {
  /**
   * @param {{ kind: 'playlists' | 'groups' | 'channels', id: string, index: number }} input the new place among the pins of its kind that show
   */
  'shell.movePin': async ({ kind, id, index }) => {
    const { pinnedPlaylists, pinnedSubscriptionGroups, pinnedChannels } = getPinned()
    /** @type {string[]} */
    const order = kind === 'playlists'
      ? pinnedPlaylists.value.map(playlist => playlist._id)
      : (kind === 'groups' ? pinnedSubscriptionGroups : pinnedChannels).value.map((/** @type {any} */ pin) => pin.id)
    const from = order.indexOf(id)
    if (from === -1) return
    order.splice(from, 1)
    order.splice(Math.max(0, Math.min(index, order.length)), 0, id)
    // The saved list can hold pins that do not show, such as deleted playlists.
    const [action, getId] = /** @type {[string, (item: any) => string]} */ ({
      playlists: ['updatePinnedPlaylistIds', (/** @type {string} */ item) => item],
      groups: ['updatePinnedSubscriptionGroupIds', (/** @type {string} */ item) => item],
      channels: ['updatePinnedChannels', (/** @type {any} */ item) => item.id],
    }[kind])
    if (await store.dispatch(action, (/** @type {any[]} */ items) => moveItemToRenderedOrder(items, getId, id, order)) === false) {
      throw new Error('The pins could not be saved')
    }
  },
  /** Refreshes the feed that the subscriptions open to. */
  'shell.refreshSubscriptions': () => getHoldRefresh().refresh(),
}
