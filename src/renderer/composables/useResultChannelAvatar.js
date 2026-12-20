import { onBeforeUnmount, ref, watch } from 'vue'

import store from '../store/index'

import { youtubeImageUrlToInvidious } from '../helpers/api/invidious-image-url'
import { getLocalVideoChannels } from '../helpers/api/lazyVideoLookups'
import { fetchChannelInfo, getCachedChannelInfo, runChannelRequest } from '../helpers/channel-preferences'
import { getResultAuthorThumbnailUrl } from '../helpers/result-channel-avatar'
import { isCollaborativeVideoAuthor } from '../helpers/video-collaborators'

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

// Delay fallback network avatar lookups briefly so rapidly scrolled windowed
// cards do not spin up Innertube/fetch requests for channels that flash past.
const AVATAR_NETWORK_DEFER_MS = 150

/**
 * Resolves the channel avatar for a video or playlist result.
 * @param {import('vue').Ref<object>} result
 * @param {import('vue').Ref<string | null>} channelId
 * @param {import('vue').ComputedRef<boolean>} enabled
 */
export function useResultChannelAvatar(result, channelId, enabled) {
  const channelThumbnail = ref(null)
  const channelThumbnails = ref([null])
  let loadGeneration = 0
  let deferTimer = null

  function cancelDeferredLookup() {
    if (deferTimer !== null) {
      clearTimeout(deferTimer)
      deferTimer = null
    }
  }

  async function resolveThumbnail() {
    cancelDeferredLookup()
    const generation = ++loadGeneration
    channelThumbnail.value = null
    channelThumbnails.value = [null]

    if (!enabled.value) {
      return
    }

    const resolvingChannelId = channelId.value
    const directThumbnail = getResultAuthorThumbnailUrl(result.value)
    const cachedChannel = getCachedChannelInfo(
      resolvingChannelId,
      store.getters.getSubscribedChannelsById
    )
    const cachedThumbnail = normalizeThumbnail(
      directThumbnail ?? cachedChannel?.thumbnail
    )

    channelThumbnail.value = cachedThumbnail
    channelThumbnails.value = [cachedThumbnail]

    if (result.value.hasCollaborators || result.value.collaborators?.length > 0 ||
      (resolvingChannelId == null && result.value.videoId &&
        (cachedThumbnail === null || isCollaborativeVideoAuthor(result.value.author)))) {
      try {
        const videoId = result.value.videoId
        // The lookup contacts YouTube directly, so other backends go without it
        const collaborators = result.value.collaborators?.length > 0
          ? result.value.collaborators
          : videoId && store.getters.getBackendPreference === 'local'
            ? await runChannelRequest(() => getLocalVideoChannels(videoId), () => generation === loadGeneration) ?? []
            : []
        if (generation !== loadGeneration) return
        if (collaborators.length > 0) {
          channelThumbnails.value = collaborators.map((channel, index) =>
            normalizeThumbnail(channel.thumbnail) ?? (index === 0 ? cachedThumbnail : null)
          )
          channelThumbnail.value = channelThumbnails.value[0]
          return
        }
      } catch {
        // Keep the available avatar when collaborator information is unavailable.
        return
      }
    }

    if (cachedThumbnail !== null) {
      return
    }

    await new Promise(resolve => {
      deferTimer = setTimeout(() => {
        deferTimer = null
        resolve()
      }, AVATAR_NETWORK_DEFER_MS)
    })
    if (generation !== loadGeneration || !enabled.value || resolvingChannelId !== channelId.value) {
      return
    }

    const resolvedChannel = await fetchChannelInfo(resolvingChannelId, {
      preference: store.getters.getBackendPreference,
      fallback: store.getters.getBackendFallback
    }, { throttle: true, isWanted: () => generation === loadGeneration })

    if (
      generation === loadGeneration &&
      resolvingChannelId === channelId.value
    ) {
      channelThumbnail.value = normalizeThumbnail(resolvedChannel?.thumbnail)
      channelThumbnails.value = [channelThumbnail.value]
    }
  }

  watch([result, channelId, enabled], resolveThumbnail, { immediate: true })

  onBeforeUnmount(() => {
    cancelDeferredLookup()
    loadGeneration++
  })

  return { channelThumbnail, channelThumbnails }
}
