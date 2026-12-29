// Stands in for src/datastores/index.js with datastores in memory.
import { memoryDatastore as create } from './memory-datastore.mjs'

export const settings = create('settings')
export const profiles = create('profiles')
export const playlists = create('playlists')
export const history = create('history')
export const watchStats = create('watch-stats')
export const recommendations = create('recommendations')
export const searchHistory = create('search-history')
export const subscriptionCache = null
export const tabSession = create('tab-session')
export const liveReminders = create('live-reminders')
export const videoMetadataCache = create('video-metadata-cache')
export const feedCache = create('feed-cache')
export const channelIndex = create('channel-index')
export const commentPins = create('comment-pins')
export const syncSnapshot = create('sync-snapshot')
export const accountRatings = create('account-ratings')

export const profileDatastorePrefix = id => `profile-${id}`
export const loadLegacySubscriptionCache = async () => []
export const removeLegacySubscriptionCache = async () => {}
export const onLegacyDatastoreChanges = () => {}
export const onLegacyDatastoreImported = () => {}
export const dropProfileDatastores = async () => {}
export const waitForDatastores = async () => {}

const profileScopes = new Map()
export function profileDatastores(id) {
  if (!profileScopes.has(id)) {
    profileScopes.set(id, { history: create('history'), watchStats: create('watch-stats'), recommendations: create('recommendations'), playlists: create('playlists'), searchHistory: create('search-history'), commentPins: create('comment-pins') })
  }
  return profileScopes.get(id)
}
