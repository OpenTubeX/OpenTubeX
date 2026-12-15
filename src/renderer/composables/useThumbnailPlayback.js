import { inject, onBeforeUnmount, watch } from 'vue'

import { getInvidiousPreviewFormats, getProxyUrl } from '../helpers/api/invidious'
import { getLocalPreviewFormats } from '../helpers/api/local'
import { getConnectionState, withoutNetworkRecovery } from '../helpers/networkRecovery'
import { avoidUnreachableGoogleVideoHost } from '../helpers/player/googleVideoFallback'
import { getIOSMediaElementUrl } from '../helpers/player/iosMediaTransport'
import { registerIOSMedia } from '../helpers/ytDlp'
import { localDateKey } from '../helpers/digitalWellbeing'
import { isThumbnailPreviewImageUsable } from '../helpers/thumbnailPreview'
import store from '../store/index'
import { browsingSuspendedKey, tabPresentedKey } from '../tabs/TabContext'
import { isVideoId } from '../../sharedUtils'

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

// Muted previews play at normal speed with no seeking. Count the media time
// actually played, including a partial second when leaving the thumbnail.
function countPreviewTime(player, isShort, signal) {
  let counted = 0
  function record() {
    const seconds = player.currentTime - counted
    if (seconds <= 0) return
    counted = player.currentTime
    store.dispatch('recordPlaybackTime', { date: localDateKey(Date.now()), seconds, isShort, incognito: true })
  }
  player.addEventListener('timeupdate', () => {
    if (player.currentTime - counted >= 1) record()
  }, { signal })
  return record
}

// Only the hovered thumbnail needs a player or observers, even across tabs.
let active = null

export function useThumbnailPlayback() {
  const presented = inject(tabPresentedKey, null)
  const suspended = inject(browsingSuspendedKey, null)
  const getters = store.getters

  function enabled() {
    return getters.getThumbnailPreviewMode !== 'off' &&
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
      getConnectionState() === 'offline' || !isVideoId(video.videoId) ||
      video.isLive || video.liveNow || video.isUpcoming || video.premiere || video.isStation) return false

    const animatedUrl = !fallback && video.thumbnailPreviewUrl
    const mode = getters.getThumbnailPreviewMode
    // Notes and notifications can lack the metadata needed to enforce a limit.
    const needsDuration = getters.getDailyLimitAction === 'fit' &&
      (getters.getDailyWatchTimeLimit > 0 || (isShort && getters.getDailyShortsLimit > 0))
    const playVideo = mode === 'video' &&
      !(getters.getDailyShortsLimit > 0 && isShort == null) &&
      (!needsDuration || Number(video.lengthSeconds) > 0) &&
      !getters.getWellbeingPlaybackBlock(isShort, video.lengthSeconds)
    if (!playVideo && !animatedUrl) return false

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
      () => getters.getThumbnailPreviewMode,
      // Stop on policy changes, even when missing metadata hides a playback block.
      () => playVideo && getters.getDailyLimitAction,
      () => playVideo && getters.getDailyWatchTimeLimit,
      () => playVideo && isShort !== false && getters.getDailyShortsLimit,
      () => getters.getWellbeingPlaybackBlock(isShort)?.kind,
      () => getters.getBackendPreference,
      () => getters.getApiServerUrl,
      () => getters.getProxyVideos,
      () => getters.getYatteeProxyVideos,
      () => getters.getWellbeingPauseRequest
    ], stop)
    let player = null
    let observer = null
    let animation = null
    let flushTime = null
    window.addEventListener('blur', stop, { signal })
    document.addEventListener('visibilitychange', stop, { signal })
    thumbnail.addEventListener('pointerdown', stop, { signal })

    function clearPlayer() {
      if (!player) return
      flushTime?.()
      player.removeEventListener('error', unavailable)
      player.pause()
      player.removeAttribute('src')
      player.load()
      player.remove()
      player = null
    }

    function unavailable() {
      if (signal.aborted || animation) return
      if (animatedUrl) {
        clearPlayer()
        animation = new Image()
        animation.className = 'thumbnailPlayback'
        animation.alt = ''
        animation.addEventListener('load', () => {
          if (isThumbnailPreviewImageUsable(animation)) thumbnail.append(animation)
          else stop()
        }, { signal })
        animation.addEventListener('error', stop, { signal })
        animation.src = animatedUrl
        return
      }
      stop()
      fallback?.()
    }

    const timer = setTimeout(async () => {
      if (!thumbnail.isConnected || document.hidden) return stop()
      observer = new IntersectionObserver(entries => {
        if (!signal.aborted && !entries.at(-1).isIntersecting) stop()
      })
      observer.observe(thumbnail)
      if (!playVideo) return unavailable()
      try {
        const backend = getters.getBackendPreference
        const formats = backend === 'local'
          ? await getLocalPreviewFormats(video.videoId, signal)
          : await withoutNetworkRecovery(() => getInvidiousPreviewFormats(video.videoId, signal))
        if (signal.aborted) return
        player = document.createElement('video')
        const source = previewSource(formats, player, backend)
        if (!source) return unavailable()
        const mediaUrl = process.env.IS_IOS ? await getIOSMediaElementUrl(source, registerIOSMedia) : source
        if (signal.aborted) return
        player.muted = true
        player.playsInline = true
        player.disablePictureInPicture = true
        player.disableRemotePlayback = true
        player.className = 'thumbnailPlayback'
        player.setAttribute('aria-hidden', 'true')
        player.addEventListener('error', unavailable, { signal })
        player.addEventListener('ended', stop, { signal })
        flushTime = countPreviewTime(player, isShort, signal)
        player.src = mediaUrl
        // Keep the thumbnail visible until the first frame is ready.
        await player.play()
        if (!signal.aborted && player) thumbnail.append(player)
      } catch {
        unavailable()
      }
    }, playVideo ? HOVER_DELAY : 250)
    signal.addEventListener('abort', () => {
      stopWatching()
      clearTimeout(timer)
      observer?.disconnect()
      clearPlayer()
      animation?.remove()
    })
    return true
  }

  onBeforeUnmount(stop)
  return { start, stop }
}
