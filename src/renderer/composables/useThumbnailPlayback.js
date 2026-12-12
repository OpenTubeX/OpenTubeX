import { inject, onBeforeUnmount, watch } from 'vue'

import { getInvidiousPreviewFormats, getProxyUrl } from '../helpers/api/invidious'
import { getLocalPreviewFormats } from '../helpers/api/local'
import { getConnectionState, withoutNetworkRecovery } from '../helpers/networkRecovery'
import { avoidUnreachableGoogleVideoHost } from '../helpers/player/googleVideoFallback'
import store from '../store/index'
import { browsingSuspendedKey, tabPresentedKey } from '../tabs/TabContext'

const HOVER_DELAY = 500

// Prefer a low-resolution stream close to the size of the thumbnail.
// The APIs name the MIME type and the dimensions differently.
function previewSource(formats, player, backend) {
  const server = store.getters.getApiServerUrl
  let best = null
  let bestScore = Infinity
  for (const format of formats) {
    const type = format.mimeType ?? format.type
    if (!type?.startsWith('video/') || !player.canPlayType(type)) continue
    const height = format.height || parseInt(format.size?.split('x')[1] || format.qualityLabel || format.resolution)
    const score = Math.abs(height - 240)
    if (score >= bestScore || !Number.isFinite(score)) continue

    let url
    try {
      url = new URL(format.url)
    } catch {
      continue
    }
    const googleVideo = url.protocol === 'https:' && url.hostname.endsWith('.googlevideo.com')
    const fromServer = backend !== 'local' && server && url.href.startsWith(server + '/')
    if (!googleVideo && !fromServer) continue
    best = backend === 'invidious' && store.getters.getProxyVideos
      ? getProxyUrl(url.href)
      : avoidUnreachableGoogleVideoHost(url.href)
    bestScore = score
  }
  return best
}

// Only the hovered thumbnail needs a player or observers, even across tabs.
let active = null

export function useThumbnailPlayback() {
  const presented = inject(tabPresentedKey, null)
  const suspended = inject(browsingSuspendedKey, null)
  const getters = store.getters

  function enabled() {
    return getters.getThumbnailPreviewMode === 'video' &&
      presented?.value !== false && !suspended?.value &&
      getters.getThumbnailPreference !== 'hidden' && !getters.getBlurThumbnails &&
      !getters.getUseDataSaverThumbnails && !getters.getShowFamilyFriendlyOnly &&
      !getters.getWellbeingStopsAutoplay
  }

  function stop() {
    // An old card can unmount after the pointer has moved to another one.
    if (active?.stop !== stop) return
    active.controller.abort()
    active = null
  }

  function start(event, video, { fallback, isShort = video.isShort } = {}) {
    if (event.pointerType !== 'mouse' || event.buttons || !enabled() || document.hidden ||
      getConnectionState() === 'offline' || !/^[\w-]{11}$/.test(video.videoId) ||
      video.isLive || video.liveNow || video.isUpcoming || video.premiere || video.isStation ||
      getters.getWellbeingPlaybackBlock(isShort, video.lengthSeconds)) return false

    // The SponsorBlock label overlaps the link and also opens the video.
    const target = event.currentTarget
    const thumbnail = target.classList.contains('sponsorBlockVideoLabel')
      ? target.parentElement.querySelector('.thumbnailLink')
      : target
    if (active?.thumbnail === thumbnail) return true
    active?.stop()
    const controller = new AbortController()
    const { signal } = controller
    active = { thumbnail, controller, stop }
    const stopWatching = watch([
      enabled,
      () => getters.getBackendPreference,
      () => getters.getApiServerUrl,
      () => getters.getProxyVideos,
      () => getters.getYatteeProxyVideos,
      () => getters.getWellbeingPauseRequest
    ], stop)
    let player = null
    let observer = null
    window.addEventListener('blur', stop, { signal })
    document.addEventListener('visibilitychange', stop, { signal })
    thumbnail.addEventListener('pointerdown', stop, { signal })

    function unavailable() {
      if (signal.aborted) return
      stop()
      fallback?.()
    }

    const timer = setTimeout(async () => {
      if (!thumbnail.isConnected || document.hidden) return stop()
      observer = new IntersectionObserver(entries => {
        if (!signal.aborted && !entries.at(-1).isIntersecting) stop()
      })
      observer.observe(thumbnail)
      try {
        const backend = getters.getBackendPreference
        const formats = backend === 'local'
          ? await getLocalPreviewFormats(video.videoId)
          : await withoutNetworkRecovery(() => getInvidiousPreviewFormats(video.videoId, signal))
        if (signal.aborted) return
        player = document.createElement('video')
        const source = previewSource(formats, player, backend)
        if (!source) return unavailable()
        player.muted = true
        player.playsInline = true
        player.disablePictureInPicture = true
        player.disableRemotePlayback = true
        player.className = 'thumbnailPlayback'
        player.setAttribute('aria-hidden', 'true')
        player.addEventListener('error', unavailable, { signal })
        player.addEventListener('ended', stop, { signal })
        player.src = source
        // Keep the thumbnail visible until the first frame is ready.
        await player.play()
        if (!signal.aborted) thumbnail.append(player)
      } catch {
        unavailable()
      }
    }, HOVER_DELAY)
    signal.addEventListener('abort', () => {
      stopWatching()
      clearTimeout(timer)
      observer?.disconnect()
      if (player) {
        player.pause()
        player.removeAttribute('src')
        player.load()
        player.remove()
      }
    })
    return true
  }

  onBeforeUnmount(stop)
  return { start, stop }
}
