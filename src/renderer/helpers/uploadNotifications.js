import store from '../store/index'
import { normalizeUploadEntries } from '../../newUploadNotifications'
import { configureAndroidUploadNotifications, observeAndroidUploads } from './androidSubscriptionRefresh'
import { collectNotificationHistory } from './notificationHistory'
import { isBlockedFromNotifications } from './subscriptionFilters'

/** The desktop main process or the Android background worker shows the notifications. */
export const supportsUploadNotifications = !!(process.env.IS_ELECTRON || process.env.IS_ANDROID)
/** @type {ReturnType<typeof import('../../newUploadNotifications').createUploadNotificationConfiguration> | null} */
let configuration = null

/**
 * @param {ReturnType<typeof import('../../newUploadNotifications').createUploadNotificationConfiguration>} value
 */
export function configureUploadNotifications(value) {
  configuration = value
  if (!supportsUploadNotifications) return Promise.resolve()
  return process.env.IS_ELECTRON
    ? window.ftElectron.subscriptionAutoRefresh.configureUploadNotifications(value)
    : configureAndroidUploadNotifications(value)
}

/**
 * Adds channels with notifications for the feed type to the set fetched for a
 * subscription feed, even when the current profile filters those channels out.
 * @param {{ id: string }[]} subscriptions
 * @param {'videos' | 'shorts' | 'live' | 'posts'} feedType
 */
export function includeNotificationChannels(subscriptions, feedType) {
  if (!supportsUploadNotifications || !store.getters.getEnableUploadNotifications || configuration?.enabled !== true) return subscriptions
  const includedIds = new Set(subscriptions.map(channel => channel.id))
  const missing = store.getters.getAllRootSubscriptions.filter(channel =>
    !includedIds.has(channel.id) && configuration.channels[channel.id]?.feedTypes.includes(feedType))
  return missing.length === 0 ? subscriptions : [...subscriptions, ...missing]
}

/**
 * Reports a freshly fetched channel feed, ordered newest first, with its
 * collaborations after the uploads. Feeds without notifications turned on are
 * not sent; the receiver would discard them.
 * @param {string} channelId
 * @param {'videos' | 'shorts' | 'live' | 'posts'} feedType
 * @param {object[]} entries
 */
export function reportSubscriptionUploads(channelId, feedType, entries) {
  if (!supportsUploadNotifications || !store.getters.getEnableUploadNotifications) return
  if (configuration?.enabled !== true || !configuration.channels[channelId]?.feedTypes.includes(feedType)) return
  // Only what the channel lists. An older upload that the cache keeps would
  // otherwise count as known, so a list without one would not start a new baseline.
  entries = entries.filter(entry => entry?.lastListedAt === undefined)
  const uploads = entries.filter(entry => entry?.isCollaboration !== true)
  // New entries are the ones before the first known one, and collaborations
  // follow the uploads, so each list is checked on its own. The receiver
  // handles reports in order, so both share one baseline.
  const lists = uploads.length === entries.length ? [entries] : [uploads]
  if (uploads.length !== entries.length && store.getters.getIncludeSubscriptionCollaborations === true) {
    lists.push(entries.filter(entry => entry?.isCollaboration === true))
  }
  for (const list of lists) {
    // The configuration leaves out blocked channels, but collaborations come from others
    const value = { channelId, feedType, entries: normalizeUploadEntries(list, entry => entry.isCollaboration === true && isBlockedFromNotifications(entry)) }
    const request = process.env.IS_ELECTRON
      ? window.ftElectron.subscriptionAutoRefresh.observeUploads(value)
      : observeAndroidUploads(value).then(collectNotificationHistory)
    request.catch(error => console.error('Failed to check for new uploads', error))
  }
}
