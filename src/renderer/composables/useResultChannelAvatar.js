import { onBeforeUnmount, shallowRef, watch } from 'vue'

import store from '../store/index'

import { youtubeImageUrlToInvidious } from '../helpers/api/invidious-image-url'
import { getLocalVideoChannels } from '../helpers/api/lazyVideoLookups'
import { fetchChannelInfo, getCachedChannelInfo, runChannelRequest } from '../helpers/channel-preferences'
import { getResultAuthorThumbnailUrl } from '../helpers/result-channel-avatar'
import { isCollaborativeVideoAuthor } from '../helpers/video-collaborators'

// Defer uncached avatar network lookups only while the page is actively
// scrolling so cards scrolled past in a few frames do not launch Innertube
// requests that immediately go stale. Static renders and tab switches still
// start lookups right away.
const SCROLL_AVATAR_SETTLE_MS = 250
let lastWindowScrollAt = -Infinity
let scrollSettleTimer = null
let scrollSettleFrame = null
/** @type {Set<() => void>} */
const deferredAvatarLookups = new Set()

function cancelScrollSettleWait() {
  if (scrollSettleTimer !== null) {
    clearTimeout(scrollSettleTimer)
    scrollSettleTimer = null
  }
  if (scrollSettleFrame !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(scrollSettleFrame)
    scrollSettleFrame = null
  }
}

function scheduleScrollSettleFlush() {
  cancelScrollSettleWait()
  scrollSettleTimer = setTimeout(() => {
    scrollSettleTimer = null
    // Under heavy CPU load a single scroll frame can exceed the timer duration,
    // so also wait for two idle animation frames before flushing deferred lookups.
    if (typeof requestAnimationFrame !== 'function') {
      flushDeferredAvatarLookups()
      return
    }
    scrollSettleFrame = requestAnimationFrame(() => {
      scrollSettleFrame = requestAnimationFrame(() => {
        scrollSettleFrame = null
        if (isActivelyScrolling()) {
          if (deferredAvatarLookups.size > 0) scheduleScrollSettleFlush()
          return
        }
        flushDeferredAvatarLookups()
      })
    })
  }, SCROLL_AVATAR_SETTLE_MS)
}

function flushDeferredAvatarLookups() {
  cancelScrollSettleWait()
  const pending = [...deferredAvatarLookups]
  deferredAvatarLookups.clear()
  for (const run of pending) run()
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('scroll', () => {
    lastWindowScrollAt = performance.now()
    if (deferredAvatarLookups.size > 0) {
      scheduleScrollSettleFlush()
    }
  }, { passive: true })
}

function isActivelyScrolling() {
  return typeof performance !== 'undefined' && (performance.now() - lastWindowScrollAt) < SCROLL_AVATAR_SETTLE_MS
}

/**
 * @param {() => void} run
 * @returns {() => void} cancel
 */
function scheduleAfterScrollSettles(run) {
  deferredAvatarLookups.add(run)
  if (scrollSettleTimer === null && scrollSettleFrame === null) {
    scheduleScrollSettleFlush()
  }
  return () => {
    deferredAvatarLookups.delete(run)
  }
}

function normalizeThumbnail(url) {
  if (typeof url !== 'string' || url === '') {
    return null
  }

  const normalizedUrl = url.startsWith('//') ? `https:${url}` : url
  return store.getters.getBackendPreference === 'invidious'
    ? youtubeImageUrlToInvidious(normalizedUrl, store.getters.getCurrentInvidiousInstanceUrl)
    : normalizedUrl
}

/**
 * The channel avatar of a result that is known without a request: included
 * with the result, or of a subscribed or already loaded channel.
 * @param {object} result
 * @param {string | null} channelId
 * @returns {string | null}
 */
export function getKnownResultChannelThumbnail(result, channelId) {
  return normalizeThumbnail(
    getResultAuthorThumbnailUrl(result) ??
    getCachedChannelInfo(channelId, store.getters.getSubscribedChannelsById)?.thumbnail
  ) ?? normalizeThumbnail(channelId ? store.getters.getChannelThumbnail(channelId) : null)
}

/**
 * Resolves the channel avatar for a video or playlist result.
 * @param {import('vue').Ref<object>} result
 * @param {import('vue').Ref<string | null>} channelId
 * @param {import('vue').ComputedRef<boolean>} enabled
 */
export function useResultChannelAvatar(result, channelId, enabled) {
  const channelThumbnail = shallowRef(null)
  const channelThumbnails = shallowRef([null])
  let loadGeneration = 0
  let cancelDeferred = null

  function clearDeferred() {
    if (cancelDeferred !== null) {
      cancelDeferred()
      cancelDeferred = null
    }
  }

  async function resolveCollaborators(videoId, cachedThumbnail, generation) {
    try {
      const collaborators = videoId && store.getters.getBackendPreference === 'local'
        ? await runChannelRequest(() => getLocalVideoChannels(videoId), () => generation === loadGeneration) ?? []
        : []
      if (generation !== loadGeneration) return
      if (collaborators.length > 0) {
        const mapped = collaborators.map((channel, index) =>
          normalizeThumbnail(channel.thumbnail) ?? (index === 0 ? cachedThumbnail : null)
        )
        channelThumbnails.value = mapped
        channelThumbnail.value = mapped[0]
        return
      }
    } catch {
      // Keep the available avatar when collaborator information is unavailable.
      return
    }
    if (cachedThumbnail === null && generation === loadGeneration) {
      scheduleOrFetchAvatar(channelId.value, generation)
    }
  }

  async function fetchAvatar(resolvingChannelId, generation) {
    if (generation !== loadGeneration) return
    const resolvedChannel = await fetchChannelInfo(resolvingChannelId, {
      preference: store.getters.getBackendPreference,
      fallback: store.getters.getBackendFallback
    }, { throttle: true, isWanted: () => generation === loadGeneration })

    if (
      generation === loadGeneration &&
      resolvingChannelId === channelId.value
    ) {
      const normalized = normalizeThumbnail(resolvedChannel?.thumbnail)
      channelThumbnail.value = normalized
      channelThumbnails.value = [normalized]
    }
  }

  function scheduleOrFetchAvatar(resolvingChannelId, generation) {
    if (isActivelyScrolling()) {
      cancelDeferred = scheduleAfterScrollSettles(() => {
        cancelDeferred = null
        fetchAvatar(resolvingChannelId, generation)
      })
      return
    }
    return fetchAvatar(resolvingChannelId, generation)
  }

  function resolveThumbnail() {
    clearDeferred()
    const generation = ++loadGeneration

    if (!enabled.value) {
      if (channelThumbnail.value !== null) channelThumbnail.value = null
      if (channelThumbnails.value.length !== 1 || channelThumbnails.value[0] !== null) {
        channelThumbnails.value = [null]
      }
      return
    }

    const item = result.value
    const resolvingChannelId = channelId.value
    const directThumbnail = getResultAuthorThumbnailUrl(item)
    const cachedChannel = directThumbnail
      ? null
      : getCachedChannelInfo(resolvingChannelId, store.getters.getSubscribedChannelsById)
    const cachedThumbnail = normalizeThumbnail(
      directThumbnail ?? cachedChannel?.thumbnail
    )

    if (item.collaborators?.length > 0) {
      const mapped = item.collaborators.map((channel, index) =>
        normalizeThumbnail(channel.thumbnail) ?? (index === 0 ? cachedThumbnail : null)
      )
      channelThumbnails.value = mapped
      channelThumbnail.value = mapped[0]
      return
    }

    channelThumbnail.value = cachedThumbnail
    channelThumbnails.value = [cachedThumbnail]

    if (item.hasCollaborators ||
      (resolvingChannelId == null && item.videoId &&
        (cachedThumbnail === null || isCollaborativeVideoAuthor(item.author)))) {
      return resolveCollaborators(item.videoId, cachedThumbnail, generation)
    }

    if (cachedThumbnail !== null) {
      return
    }

    return scheduleOrFetchAvatar(resolvingChannelId, generation)
  }

  watch([result, channelId, enabled], resolveThumbnail, { immediate: true })

  onBeforeUnmount(() => {
    clearDeferred()
    loadGeneration++
  })

  return { channelThumbnail, channelThumbnails }
}
