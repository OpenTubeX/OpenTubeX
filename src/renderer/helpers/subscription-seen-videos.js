import { computed, isReactive, markRaw, shallowRef, toRaw } from 'vue'
import { mergeSubscriptionSeenVideos } from '../../subscriptionSeenVideos.js'
import { isHistoryEntryWatched } from '../../history.js'
import { mergeSubscriptionSeenPosts } from '../../subscriptionSeenPosts.js'
import { isSeenMarksState } from '../../seenMarks.js'
import { feedEntryInScope, isNewInFeedScope } from '../../subscriptionFeedState.js'

const cacheSelectors = new WeakMap()

/**
 * The cached feeds as a data scope shows them, with its seen marks.
 * @param {Record<string, any>} cache
 * @param {unknown} seenVideos
 * @param {string | null} [scope] A separate profile's ID, or null for the shared data
 */
export function applySubscriptionSeenVideosToCache(cache, seenVideos, scope = null) {
  return applySubscriptionSeenEntriesToCache(cache, seenVideos, 'videos', 'videoId', mergeSubscriptionSeenVideos, scope)
}

/**
 * @param {Record<string, any>} cache
 * @param {unknown} seenPosts
 * @param {string | null} [scope] see {@link applySubscriptionSeenVideosToCache}
 */
export function applySubscriptionSeenPostsToCache(cache, seenPosts, scope = null) {
  return applySubscriptionSeenEntriesToCache(cache, seenPosts, 'posts', 'postId', mergeSubscriptionSeenPosts, scope)
}

function applySubscriptionSeenEntriesToCache(cache, seenEntries, entriesKey, idKey, merge, scope) {
  // The store's marks are indexed already, and reactive per video.
  const index = entries => isSeenMarksState(entries)
    ? entries.byId
    : new Map(merge([], entries).map(entry => [entry[idKey], entry]))
  const indexSeenEntries = () => index(seenEntries)
  // Plain mutable inputs cannot invalidate computed results. Keep those calls
  // uncached, as with the feed's entry snapshots.
  const canCache = isReactive(cache) && (typeof seenEntries === 'string' || isReactive(seenEntries) ||
    isSeenMarksState(seenEntries))
  let selectors
  if (canCache) {
    selectors = cacheSelectors.get(cache)
    if (!selectors || selectors.entriesKey !== entriesKey || selectors.scope !== scope) {
      const source = shallowRef(seenEntries)
      const indexRef = computed(() => index(source.value))
      const hasUnseen = computed(() => {
        const current = source.value
        if (isSeenMarksState(current) && typeof current.unseenCount === 'number') {
          return current.unseenCount > 0
        }
        const map = indexRef.value
        for (const entry of toRaw(map).values()) {
          if (entry.unseenAt >= entry.seenAt) return true
        }
        return false
      })
      selectors = {
        source,
        entriesKey,
        scope,
        index: indexRef,
        hasUnseen,
        channels: new WeakMap()
      }
      cacheSelectors.set(cache, selectors)
    }
    selectors.source.value = seenEntries
  }
  const byId = selectors ? selectors.index.value : indexSeenEntries()
  // A separate profile's feeds show its own state even without marks.
  if (byId.size === 0 && scope === null) return cache

  if (selectors) {
    if (!selectors.view) {
      selectors.view = new Proxy(cache, {
        get(target, channelId) {
          const cached = Reflect.get(target, channelId)
          if (!cached?.[entriesKey]?.length) return cached
          if (!isReactive(cached)) return applySeenEntriesToChannel(cached, selectors.index.value, entriesKey, idKey, undefined, scope)
          // Without unseen-override marks on the shared scope, a channel array
          // containing no new entries cannot change under any seen mark; reading
          // `cached[entriesKey]` tracks array replacement while `toRaw` avoids
          // proxying every entry.
          if (scope === null && !selectors.hasUnseen.value) {
            const list = toRaw(cached[entriesKey])
            let hasNew = false
            for (let i = 0; i < list.length; i++) {
              if (list[i].isNewInSubscriptionFeed === true) {
                hasNew = true
                break
              }
            }
            if (!hasNew) return cached
          }
          let channel = selectors.channels.get(cached)
          if (!channel) {
            // Retain each channel's ID list and effective marks across edits to
            // the shared seen list. Opening one video must not reapply marks to
            // every cached video or recreate unchanged channel objects.
            // Entries keep their IDs, so only the list is tracked. Reading each
            // entry through its proxy would make every cached entry reactive at
            // startup, while `includes` tracks any change to the list as a whole.
            const ids = computed(() => {
              const list = cached[entriesKey]
              list.includes(undefined)
              return toRaw(list).map(entry => entry[idKey])
            })
            const marks = computed(previous => {
              const index = selectors.index.value
              // Depend on any change to the marks rather than on each ID, which
              // would add a dependency per cached entry. The comparison below
              // keeps the channel unchanged unless its own marks changed.
              const lookup = index.size === 0 ? index : toRaw(index)
              const relevant = new Map()
              for (const id of ids.value) {
                const seen = lookup.get(id)
                if (seen) relevant.set(id, seen)
              }
              if (previous?.size === relevant.size && [...relevant].every(([id, seen]) => {
                const old = previous.get(id)
                return old && old.seenAt === seen.seenAt && old.unseenAt === seen.unseenAt &&
                  old.isMembersOnly === seen.isMembersOnly
              })) return previous
              return relevant
            })
            channel = computed(() => applySeenEntriesToChannel(cached, marks.value, entriesKey, idKey, ids.value, scope))
            selectors.channels.set(cached, channel)
          }
          return channel.value
        }
      })
    }
    return selectors.view
  }

  return Object.fromEntries(Object.entries(cache).map(([channelId, cached]) => {
    if (!cached?.[entriesKey]?.length) return [channelId, cached]
    return [channelId, applySeenEntriesToChannel(cached, byId, entriesKey, idKey, undefined, scope)]
  }))
}

function applySeenEntriesToChannel(cached, byId, entriesKey, idKey, ids, scope = null) {
  if (byId.size === 0 && scope === null) return cached
  const sourceEntries = cached[entriesKey]
  let entries = null
  for (let index = 0; index < sourceEntries.length; index++) {
    const cachedVideo = sourceEntries[index]
    const scoped = scope === null ? cachedVideo : feedEntryInScope(cachedVideo, scope)
    const video = applySeenMark(scoped, byId.get(ids ? ids[index] : cachedVideo[idKey]))
    if (video !== cachedVideo) {
      if (entries === null) entries = sourceEntries.slice(0, index)
      entries.push(video)
    } else if (entries !== null) {
      entries.push(cachedVideo)
    }
  }
  return entries !== null ? { ...cached, [entriesKey]: isReactive(sourceEntries) ? entries : markRaw(entries) } : cached
}

function applySeenMark(video, seen) {
  if (!seen) return video
  if (seen.unseenAt >= seen.seenAt) {
    return video.isNewInSubscriptionFeed ? video : { ...video, isNewInSubscriptionFeed: true }
  }
  // A members-only upload becoming public is new content again.
  if (!video.isNewInSubscriptionFeed ||
      (seen.isMembersOnly && video.isMembersOnly === false)) return video
  return { ...video, isNewInSubscriptionFeed: false }
}

/**
 * Whether a cached feed entry is new in a data scope with its seen marks, as
 * {@link applySubscriptionSeenVideosToCache} would show it. Looking up only
 * the entry's own mark lets a card update without rebuilding the whole feed.
 * @param {Record<string, any> | null | undefined} entry
 * @param {Map<string, any> | null | undefined} seenById
 * @param {string | null} [scope] see {@link applySubscriptionSeenVideosToCache}
 * @param {string} [idKey]
 * @returns {boolean}
 */
export function isSubscriptionEntryNew(entry, seenById, scope = null, idKey = 'videoId') {
  // Only cached feed entries have a seen state; the same video elsewhere has none.
  if (typeof entry?.isNewInSubscriptionFeed !== 'boolean') return false
  const isNew = isNewInFeedScope(entry, scope)
  const id = entry[idKey]
  const seen = id != null ? seenById?.get(id) : undefined
  // The rules of `applySeenMark`
  if (!seen) return isNew
  if (seen.unseenAt >= seen.seenAt) return true
  return isNew && !!seen.isMembersOnly && entry.isMembersOnly === false
}

// Merges the marks of the data scope the store shows, whose history the
// videos marked unseen leave. `assertActive` throws once the store shows
// another profile's data, whose marks must not reach this sync's collections.
export async function syncSubscriptionSeenVideos(client, store, assertActive = () => {}) {
  const remote = await client.getSeenVideos()
  assertActive()
  await store.dispatch('mergeSubscriptionSeenVideos', remote)
  assertActive()
  // Like the merges, the upload leaves out videos watched since their marks.
  const merged = mergeSubscriptionSeenVideos(store.state.settings.subscriptionSeenVideos,
    [], store.state.history?.historyCacheById ?? {})
  const unseenById = new Map(merged.filter(entry => entry.unseenAt >= entry.seenAt)
    .map(entry => [entry.videoId, entry.unseenAt]))
  if (unseenById.size > 0) {
    // History sync runs first. An older completed record must not undo the
    // reverse action, while watching again after it still counts as watched.
    for (const history of toRaw(store.state.history.historyCacheSorted)) {
      if (isHistoryEntryWatched(history) &&
          unseenById.get(history.videoId) > (history.timeWatched ?? 0)) {
        await store.dispatch('updateHistory', { ...history, isWatched: false })
        assertActive()
      }
    }
    for (const history of await client.getWatchHistory() ?? []) {
      if (history.metadata.watched_state === 'completed' &&
          unseenById.get(history.video.id) > (history.metadata.added_date ?? 0)) {
        await client.putWatchHistory({
          ...history,
          metadata: {
            ...history.metadata,
            watched_state: history.metadata.position_millis > 0 ? 'watching' : 'planned'
          }
        })
      }
    }
  }
  await client.putSeenVideos(merged)
  return merged.length
}

export async function syncSubscriptionSeenPosts(client, store, assertActive = () => {}) {
  const remote = await client.getSeenPosts()
  assertActive()
  await store.dispatch('mergeSubscriptionSeenPosts', remote)
  assertActive()
  const merged = mergeSubscriptionSeenPosts(store.state.settings.subscriptionSeenPosts, [])
  await client.putSeenPosts(merged)
  return merged.length
}
