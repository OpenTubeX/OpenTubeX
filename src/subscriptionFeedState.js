// A cached entry's `isNewInSubscriptionFeed` is its state in the feeds of the
// profiles that share their data. Separate profiles see the entry as new when
// it arrived as new (`arrivedNewInSubscriptionFeed`), unless they saw it, which
// `separateProfileFeedStates` records by their key. Their feeds show their own
// state as `isNewInSubscriptionFeed`, and keep the shared one in
// `sharedNewInSubscriptionFeed` and the profile in `subscriptionFeedScope`,
// see `feedEntryInScope`.

/**
 * The prefix keeps any profile ID, such as `__proto__`, an ordinary key.
 * @param {string} scope A separate profile's ID
 */
function feedStateKey(scope) {
  return `profile:${scope}`
}

/**
 * Whether a cached entry is new in the feeds of a data scope.
 * @param {Record<string, any> | null | undefined} entry
 * @param {string | null} scope A separate profile's ID, or null for the shared data
 */
export function isNewInFeedScope(entry, scope) {
  if (scope === null) return entry?.isNewInSubscriptionFeed === true
  const states = entry?.separateProfileFeedStates
  const key = feedStateKey(scope)
  const own = states && Object.hasOwn(states, key) ? states[key] : undefined
  // Entries cached before separate profiles only have the shared state.
  return (own ?? entry?.arrivedNewInSubscriptionFeed ?? entry?.isNewInSubscriptionFeed) === true
}

/**
 * A cached entry as the feeds of a data scope show it.
 * @template {Record<string, any>} T
 * @param {T} entry
 * @param {string | null} scope
 * @returns {T}
 */
export function feedEntryInScope(entry, scope) {
  if (scope === null) return entry
  const isNew = isNewInFeedScope(entry, scope)
  return {
    ...entry,
    isNewInSubscriptionFeed: isNew,
    sharedNewInSubscriptionFeed: entry.isNewInSubscriptionFeed === true,
    subscriptionFeedScope: scope,
  }
}

/**
 * The entry to cache for an entry of a separate profile's feeds, see
 * {@link feedEntryInScope}. Other entries, such as newly fetched ones, are
 * cached as they are.
 * @template {Record<string, any>} T
 * @param {T} entry
 * @returns {T}
 */
export function toCachedFeedEntry(entry) {
  const scope = entry?.subscriptionFeedScope
  if (typeof scope !== 'string') return entry
  const { sharedNewInSubscriptionFeed, separateProfileFeedStates, subscriptionFeedScope: _scope, ...cached } = entry
  const states = { ...separateProfileFeedStates }
  const key = feedStateKey(scope)
  // An entry that the profile sees as it arrived needs no state of its own.
  if (entry.isNewInSubscriptionFeed === ((cached.arrivedNewInSubscriptionFeed ?? sharedNewInSubscriptionFeed) === true)) {
    delete states[key]
  } else {
    states[key] = entry.isNewInSubscriptionFeed === true
  }
  return /** @type {T} */ ({
    ...cached,
    isNewInSubscriptionFeed: sharedNewInSubscriptionFeed === true,
    ...(Object.keys(states).length > 0 ? { separateProfileFeedStates: states } : {}),
  })
}

/**
 * A mark that an entry was seen in the feeds of a data scope, see
 * {@link preserveSubscriptionSeenEntries}.
 * @param {Record<string, any>} fields The entry's ID and members-only state
 * @param {string | null} scope
 */
export function seenFeedEntryMark(fields, scope) {
  return scope === null
    ? { ...fields, isNewInSubscriptionFeed: false }
    : { ...fields, separateProfileFeedStates: { [feedStateKey(scope)]: false } }
}

/** @param {Record<string, any>} entry */
function hasSeenState(entry) {
  return entry?.isNewInSubscriptionFeed === false ||
    Object.values(entry?.separateProfileFeedStates ?? {}).includes(false)
}

// Refresh responses can have been prepared before a seen action completed.
// Preserve that action without replacing newer metadata or hiding new entries.
// It applies to the shared state and to each separate profile's.
export function preserveSubscriptionSeenEntries(entries, previousEntries, idKey = 'videoId') {
  if (!Array.isArray(entries)) return []
  const normalizedPreviousEntries = Array.isArray(previousEntries) ? previousEntries : []
  const seen = new Map(normalizedPreviousEntries
    .filter(entry => hasSeenState(entry) &&
      typeof entry[idKey] === 'string' && entry[idKey].length > 0)
    .map(entry => [entry[idKey], entry]))
  if (seen.size === 0) return entries
  let changed = false
  const merged = entries.map(entry => {
    const previous = seen.get(entry[idKey])
    if (!previous || (previous.isMembersOnly === true && entry.isMembersOnly === false)) return entry
    let result = entry
    if (previous.isNewInSubscriptionFeed === false && entry.isNewInSubscriptionFeed === true) {
      // Separate profiles still see an entry cached before they existed as new.
      result = { arrivedNewInSubscriptionFeed: true, ...result, isNewInSubscriptionFeed: false }
    }
    for (const [key, state] of Object.entries(previous.separateProfileFeedStates ?? {})) {
      const states = result.separateProfileFeedStates
      const current = states && Object.hasOwn(states, key)
        ? states[key]
        : result.arrivedNewInSubscriptionFeed ?? result.isNewInSubscriptionFeed
      if (state !== false || current !== true) continue
      result = { ...result, separateProfileFeedStates: { ...states, [key]: false } }
    }
    if (result !== entry) changed = true
    return result
  })
  return changed ? merged : entries
}

/**
 * The most uploads a channel's Videos, Shorts or Live feed keeps cached,
 * counting those the latest write returned. That is two pages of a channel's
 * Videos tab, the most a scraper refresh returns, and four RSS feeds of 15.
 * Every channel's entries stay in memory and are read in full at startup and
 * for each feed, so a cap bounds that by the number of subscriptions, while
 * an age limit would let a channel that uploads many times a day grow without
 * one. The startup snapshot keeps its own smaller limits.
 */
export const MAX_CACHED_FEED_UPLOADS = 60

/**
 * Feeds that keep the older uploads a refresh no longer returns, see
 * {@link keepOlderSubscriptionUploads}. Posts are replaced as before.
 */
export const OLDER_UPLOADS_FEED_FIELDS = new Set(['videos', 'shorts', 'liveStreams'])

/**
 * @param {any} entry
 * @returns {number} NaN when unknown
 */
function publishedTime(entry) {
  return entry.published == null ? NaN : Number(entry.published)
}

/** @param {any} entry */
function isCachedUpload(entry) {
  return typeof entry?.videoId === 'string' && entry.isCollaboration !== true
}

/**
 * The entries a feed write stores: `entries`, which win as they are, followed
 * by the stored uploads older than every upload they list, until the feed
 * holds {@link MAX_CACHED_FEED_UPLOADS}. Refreshes return only a channel's
 * newest uploads, so without this, uploads that an earlier refresh found
 * would drop out of the feeds.
 *
 * Stored uploads newer than one the write lists are dropped when the write
 * leaves them out, as the channel deleted or privated them, or they moved to
 * another feed, see `findMissingFeedEntries`. A write that lists none of the
 * stored uploads keeps only those published before every upload it lists.
 * Upcoming and live entries are
 * only kept while a write lists them, since their state is outdated once it
 * doesn't. A write without uploads, from a channel that has none, keeps none.
 * Collaborations follow their own check and are not kept here, see
 * {@link keepStoredSubscriptionCollaborations}; they stay after the uploads.
 *
 * A kept upload records in `lastListedAt` when a write last listed it, the
 * time of the stored feed when it is first kept, so removal tracking doesn't
 * take it as seen by the writes that only kept it.
 * @template {Record<string, any>} T
 * @param {T[]} entries newest first
 * @param {T[] | null | undefined} storedEntries newest first
 * @param {unknown} storedAt the time of the stored feed
 * @returns {T[]} `entries` itself when nothing is kept
 */
export function keepOlderSubscriptionUploads(entries, storedEntries, storedAt) {
  if (!Array.isArray(entries) || !Array.isArray(storedEntries) || storedEntries.length === 0) return entries
  const uploads = entries.filter(isCachedUpload)
  if (uploads.length === 0 || uploads.length >= MAX_CACHED_FEED_UPLOADS) return entries
  const listed = new Set(uploads.map(entry => entry.videoId))
  const stored = storedEntries.filter(isCachedUpload)
  const lastListed = stored.findLastIndex(entry => listed.has(entry.videoId))
  // Without a common upload, the stored ones are older only when the new ones
  // pushed them all out, and not when the channel removed its newest uploads.
  const known = lastListed === -1 ? uploads.map(publishedTime).filter(Number.isFinite) : []
  const oldest = lastListed === -1 ? (known.length > 0 ? Math.min(...known) : NaN) : Infinity
  const kept = stored.slice(lastListed + 1)
    .filter(entry => !listed.has(entry.videoId) && entry.isUpcoming !== true && entry.premiere !== true &&
      entry.liveNow !== true && entry.isLive !== true && (lastListed !== -1 || publishedTime(entry) <= oldest))
    .slice(0, MAX_CACHED_FEED_UPLOADS - uploads.length)
  if (kept.length === 0) return entries
  const listedAt = storedAt == null ? NaN : new Date(/** @type {any} */ (storedAt)).getTime()
  if (Number.isFinite(listedAt)) {
    for (let index = 0; index < kept.length; index++) {
      if (kept[index].lastListedAt === undefined) kept[index] = { ...kept[index], lastListedAt: listedAt }
    }
  }
  return uploads.length === entries.length
    ? entries.concat(kept)
    : uploads.concat(kept, entries.filter(entry => !isCachedUpload(entry)))
}

/**
 * The uploads of `entries` with the collaborations of `storedEntries`. A
 * channel's collaborations are found by their own check, so a videos write
 * that does not store a check keeps the stored ones, even when another window
 * stored them after this write was prepared. Their state, such as a premiere
 * that went live, comes from the write when it lists them too.
 * @param {object[]} entries
 * @param {object[] | undefined} storedEntries
 */
export function keepStoredSubscriptionCollaborations(entries, storedEntries) {
  const collaborations = Array.isArray(storedEntries) ? storedEntries.filter(entry => entry?.isCollaboration === true) : []
  if (collaborations.length === 0 && !entries.some(entry => entry?.isCollaboration === true)) return entries
  const uploads = entries.filter(entry => entry?.isCollaboration !== true)
  const uploadIds = new Set(uploads.map(entry => entry.videoId))
  const written = new Map(entries.filter(entry => entry?.isCollaboration === true).map(entry => [entry.videoId, entry]))
  return uploads.concat(collaborations
    .filter(entry => !uploadIds.has(entry.videoId))
    .map(entry => written.get(entry.videoId) ?? entry))
}

/**
 * Whether a write stores the collaborations of a check made before the
 * stored one, which another window wrote first.
 * @param {number | null | undefined} checkedAt
 * @param {number | null | undefined} storedCheckedAt
 */
export function isOlderCollaborationCheck(checkedAt, storedCheckedAt) {
  return typeof checkedAt === 'number' && typeof storedCheckedAt === 'number' && checkedAt < storedCheckedAt
}

export function subscriptionFeedField(tab) {
  const field = { videos: 'videos', shorts: 'shorts', live: 'liveStreams', posts: 'communityPosts' }[tab]
  if (!field) throw new Error('Invalid subscription feed')
  return field
}
