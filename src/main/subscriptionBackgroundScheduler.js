import { buildRequestDiagnostic } from '../renderer/helpers/api/requestDiagnostics.js'
import { mapConcurrently } from '../renderer/helpers/concurrent-map.js'

const FEED_TYPES = ['videos', 'shorts', 'live', 'posts']
const CATEGORIES = { videos: 'subscription videos', shorts: 'subscription Shorts', live: 'subscription live streams', posts: 'subscription posts' }

/** Native/background scheduling is independent of renderer timers and visibility. */
export function createSubscriptionBackgroundScheduler({ fetchChannel, saveResult, now = Date.now }) {
  let configuration = null
  let background = false
  let active = null
  const idleWaiters = []
  const deadlines = new Map()
  const intervals = new Map()

  function feeds() {
    return (configuration?.profiles ?? []).flatMap(profile => FEED_TYPES.flatMap(feedType => {
      const interval = Number(configuration.intervals?.[feedType])
      const channelIds = profile.channels?.[feedType]
      if (!Number.isFinite(interval) || interval <= 0 || !Array.isArray(channelIds) || !channelIds.length) return []
      return [{ profileId: profile.id, feedType, interval, channelIds, key: `${profile.id}:${feedType}` }]
    }))
  }

  return {
    configure(value) {
      active?.abort()
      configuration = value
      if (value.enabled === false) background = false
      const wanted = new Set()
      for (const feed of feeds()) {
        wanted.add(feed.key)
        if (intervals.get(feed.key) !== feed.interval) deadlines.set(feed.key, now() + feed.interval)
        intervals.set(feed.key, feed.interval)
      }
      for (const key of deadlines.keys()) {
        if (!wanted.has(key)) {
          deadlines.delete(key)
          intervals.delete(key)
        }
      }
    },
    async setBackground(value) {
      background = value
      if (!value && active) {
        active.abort()
        await new Promise(resolve => idleWaiters.push(resolve))
      }
    },
    completed(profileId, feedType, timestamp) {
      const key = `${profileId}:${feedType}`
      if (intervals.has(key) && Number.isFinite(timestamp)) {
        deadlines.set(key, Math.max(deadlines.get(key) ?? 0, timestamp + intervals.get(key)))
      }
    },
    async tick() {
      if (!background || active || !configuration) return
      const controller = new AbortController()
      active = controller
      const snapshot = configuration
      try {
        for (const feedType of FEED_TYPES) {
          const due = feeds().filter(feed => feed.feedType === feedType && deadlines.get(feed.key) <= now())
          const feedsByChannel = new Map()
          for (const feed of due) {
            for (const channelId of new Set(feed.channelIds)) {
              const channelFeeds = feedsByChannel.get(channelId)
              if (channelFeeds) channelFeeds.push(feed)
              else feedsByChannel.set(channelId, [feed])
            }
          }
          const failed = new Set()
          const retryLater = []
          const refreshChannel = async (channelId, retryLaterOnFailure) => {
            const targets = feedsByChannel.get(channelId)
            let payload
            try {
              payload = await fetchChannel(snapshot, feedType, channelId, controller.signal)
            } catch (error) {
              if (controller.signal.aborted) {
                for (const feed of targets) failed.add(feed.key)
                return
              }
              // Errors such as HTTP 404 or 500 often go away on their own, so the
              // channel is fetched again after the others. Its failure is saved
              // anyway in case the refresh stops first; the app imports results
              // oldest first, so a loaded retry clears it again. A channel
              // that YouTube reports as gone fails again, and so does one that
              // YouTube rate limits, as retrying keeps the limit going.
              if (retryLaterOnFailure && !error.channelUnavailable && error.status !== 429) {
                retryLater.push(channelId)
              } else {
                for (const feed of targets) failed.add(feed.key)
              }
              console.error('Background subscription refresh failed', error)
              // The app lists the channel above its feeds, like after a foreground refresh
              const failure = {
                kind: 'channelFailure',
                feedType,
                channelId,
                timestamp: now(),
                diagnostic: buildRequestDiagnostic(error, { category: CATEGORIES[feedType], backend: 'Subscription backend', lifecycle: 'background' }),
                unavailable: error.channelUnavailable === true
              }
              for (const feed of targets) {
                if (controller.signal.aborted) return
                try {
                  await saveResult({ ...failure, profileId: feed.profileId })
                } catch (saveError) {
                  console.error('Background subscription failure could not be saved', saveError)
                }
              }
              return
            }
            if (controller.signal.aborted) return
            // One timestamp lets the app import the shared response once.
            const timestamp = now()
            for (const feed of targets) {
              if (controller.signal.aborted) return
              try {
                await saveResult({ kind: 'channel', profileId: feed.profileId, feedType, channelId, timestamp, payload })
              } catch (error) {
                // The channel loaded, so only this profile's feed is retried sooner
                failed.add(feed.key)
                if (!controller.signal.aborted) console.error('Background subscription result could not be saved', error)
              }
            }
          }
          // Bound concurrent HTTP and memory, and share each response across profiles.
          const refreshChannels = async (ids, retryLaterOnFailure) => {
            await mapConcurrently(ids, 4, async channelId => {
              if (!controller.signal.aborted) await refreshChannel(channelId, retryLaterOnFailure)
            })
          }
          await refreshChannels([...feedsByChannel.keys()], true)
          await refreshChannels(retryLater, false)
          if (controller.signal.aborted) break
          for (const feed of due) {
            if (controller.signal.aborted) break
            const timestamp = now()
            if (!failed.has(feed.key)) {
              try {
                await saveResult({ kind: 'completion', profileId: feed.profileId, feedType, timestamp })
              } catch (error) {
                failed.add(feed.key)
                if (!controller.signal.aborted) console.error('Background subscription completion failed', error)
              }
            }
            if (!controller.signal.aborted) deadlines.set(feed.key, timestamp + (failed.has(feed.key) ? Math.min(feed.interval, 300000) : feed.interval))
          }
        }
      } finally {
        active = null
        for (const resolve of idleWaiters.splice(0)) resolve()
      }
    }
  }
}
