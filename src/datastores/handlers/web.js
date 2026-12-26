import * as baseHandlers from './base'
import { loadLegacySubscriptionCache, removeLegacySubscriptionCache } from '../index'
import { createBrowserSubscriptionCache } from '../browserSubscriptionCache'
import { getDataScope } from './dataScope.js'

export const subscriptionCache = createBrowserSubscriptionCache(
  loadLegacySubscriptionCache,
  'opentubex-subscription-cache',
  removeLegacySubscriptionCache
)

// TODO: Syncing
// Syncing on the web would involve a different implementation
// to the electron one (obviously)
// One idea would be to use a watcher-like mechanism on
// localStorage or IndexedDB to inform other tabs on the changes
// that have occurred in other tabs
//
// NOTE: NeDB uses `localForage` on the browser
// https://www.npmjs.com/package/localforage

// The app has one window, so no other window changes the feed cache
export const feedCache = {
  find: () => baseHandlers.feedCache.find(),
  write: change => baseHandlers.feedCache.write(change),
  deleteAll: () => baseHandlers.feedCache.deleteAll(),
  onChange: () => {},
}

// The app has one window, so no other window changes the account ratings
export const accountRatings = {
  find: () => baseHandlers.accountRatings.find(),
  save: rating => baseHandlers.accountRatings.save(rating),
  delete: ids => baseHandlers.accountRatings.delete(ids).then(() => null),
  deleteSignIn: signInId => baseHandlers.accountRatings.deleteSignIn(signInId).then(() => null),
  onChange: () => {},
}

/**
 * Forwards each call to the handlers `getHandlers` returns at that moment.
 * @param {() => object} getHandlers
 * @param {object} [overrides]
 */
function forward(getHandlers, overrides = {}) {
  return new Proxy(overrides, {
    get(_, property) {
      if (Object.hasOwn(overrides, property)) return overrides[property]
      const handlers = getHandlers()
      const value = handlers[property]
      return typeof value === 'function' ? value.bind(handlers) : value
    },
  })
}

export const settings = forward(() => baseHandlers.settings, {
  // The marks of the data scope active at the request, see `seenMarksSettingId`
  mergeSeenPosts: update => baseHandlers.settings.mergeSeenPosts(update, getDataScope()),
  mergeSeenVideos: update => baseHandlers.settings.mergeSeenVideos(update, getDataScope()),
  findValue: async _id => (await baseHandlers.settings._findOne(_id))?.value,
})

/**
 * The handlers of the data scope active at each call.
 * @param {'history' | 'watchStats' | 'recommendations' | 'playlists' | 'searchHistory' | 'commentPins'} key
 */
const scoped = key => forward(() => baseHandlers.scopedHandlers(getDataScope())[key])

export const history = scoped('history')
export const watchStats = scoped('watchStats')
export const recommendations = scoped('recommendations')
export const playlists = scoped('playlists')
export const searchHistory = scoped('searchHistory')
export const commentPins = scoped('commentPins')

// These classes don't require any changes from the base classes, so can be exported as-is.
export {
  profiles,
  channelIndex,
  compactAllDatastores,
  backupLibrary,
} from './base'
