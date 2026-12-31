// @ts-check
import { shallowReactive, shallowRef } from 'vue'
import { getHashtagInvidious } from '../../renderer/helpers/api/invidious'
import {
  getHashtagLocal,
  getHashtagShortsLocal,
  getHashtagVideosLocal,
  HASHTAG_PAGE_SIZE,
  hasHashtagShortsTab,
  parseLocalHashtagHeader,
  parseLocalListVideo,
  parseShort,
} from '../../renderer/helpers/api/local'
import { decode } from '../../renderer/helpers/unloadedTabTitles'
import { parseInRequestLanguage } from '../../renderer/helpers/youtube-text'
import { channelsText, t, videosText } from '../format/text.js'
import { createList, listInfo } from '../lists.js'
import { isUnsupported, loadFromBackends, showBackendError, unsupportedMessage } from './backends.js'

/** @param {any} feed */
const parseVideos = feed => parseInRequestLanguage(feed, () => feed.videos.map((/** @type {any} */ video) => parseLocalListVideo(video)).filter(Boolean))
/** @param {any} feed */
const parseShorts = feed => parseInRequestLanguage(feed, () => feed.videos.map((/** @type {any} */ short) => parseShort(short)))

/** @param {{ hashtag: string, incognito?: boolean }} input @param {{ id: string, signal: AbortSignal }} page */
export function createHashtagPage({ hashtag: address, incognito = false }, page) {
  // Hashtag pages only exist in lowercase. The casing of a description finds no videos at all.
  // Links of YouTube reach the route encoded twice.
  const hashtag = decode(decode(address)).toLowerCase()
  const status = shallowReactive({
    tab: /** @type {'videos' | 'shorts'} */ ('videos'),
    loading: true,
    failed: false,
    unsupported: false,
    counts: { videoCount: /** @type {number | null} */ (null), channelCount: /** @type {number | null} */ (null) },
    shortsLoading: false,
    shortsFailed: false,
  })
  const videos = shallowRef(/** @type {any[]} */ ([]))
  const shorts = shallowRef(/** @type {any[]} */ ([]))
  /** Loads the next page, null at the end. */
  const nextVideos = shallowRef(/** @type {(() => Promise<void>) | null} */ (null))
  /** @type {import('vue').ShallowRef<any>} */
  const nextShorts = shallowRef(null)
  /** @type {import('vue').ShallowRef<any>} */
  const feed = shallowRef(null)
  let shortsLoaded = false

  /** @param {any} first the feed that the page started with @param {number | null} position of the next videos, null at the end */
  function setLocalPosition(first, position) {
    nextVideos.value = position === null
      ? null
      : async () => {
        const shownVideoIds = new Set(videos.value.map(video => video.videoId))
        const next = /** @type {any} */ (await getHashtagVideosLocal(first, hashtag, position, shownVideoIds))
        if (page.signal.aborted) return
        videos.value = videos.value.concat(next.videos)
        setLocalPosition(first, next.nextPosition)
      }
  }

  /** @param {number} number @param {any[]} found */
  function setInvidiousPage(number, found) {
    nextVideos.value = found.length > 0
      ? async () => {
        const next = /** @type {any[]} */ (await getHashtagInvidious(hashtag, number + 1))
        if (page.signal.aborted) return
        videos.value = videos.value.concat(next)
        setInvidiousPage(number + 1, next)
      }
      : null
  }

  async function load() {
    Object.assign(status, { loading: true, failed: false, unsupported: false })
    try {
      const { api, result } = /** @type {{ api: string, result: any }} */ (await loadFromBackends(/** @type {any} */ ({
        local: (/** @type {AbortSignal} */ signal) => getHashtagLocal(hashtag, signal),
        invidious: (/** @type {AbortSignal} */ signal) => getHashtagInvidious(hashtag, 1, signal),
      }), page.signal))
      if (page.signal.aborted) return
      if (api === 'local') {
        status.counts = parseInRequestLanguage(result, () => parseLocalHashtagHeader(result.header))
        videos.value = parseVideos(result)
        feed.value = result
        setLocalPosition(result, videos.value.length > 0 ? HASHTAG_PAGE_SIZE : null)
      } else {
        videos.value = result
        setInvidiousPage(1, result)
      }
    } catch (error) {
      if (page.signal.aborted) return
      status.unsupported = isUnsupported(error)
      status.failed = !status.unsupported
    } finally {
      status.loading = false
    }
  }

  async function loadShorts() {
    if (shortsLoaded || status.shortsLoading) return
    Object.assign(status, { shortsLoading: true, shortsFailed: false })
    try {
      const found = /** @type {any} */ (await getHashtagShortsLocal(feed.value))
      if (page.signal.aborted) return
      shorts.value = parseShorts(found)
      nextShorts.value = found.has_continuation ? found : null
      shortsLoaded = true
    } catch (error) {
      if (page.signal.aborted) return
      showBackendError(error, 'local')
      status.shortsFailed = true
    } finally {
      status.shortsLoading = false
    }
  }

  const context = { page: /** @type {const} */ ('other'), incognito, canHideVideo: true }
  /** Shows the failure of a next page, which the list keeps for its button. @param {unknown} error @returns {never} */
  const fail = error => {
    showBackendError(error, feed.value ? 'local' : 'invidious')
    throw error
  }
  const lists = {
    videos: createList(`${page.id}/videos`, {
      items: () => videos.value,
      context,
      hasMore: () => nextVideos.value !== null,
      more: () => nextVideos.value?.().catch(fail) ?? Promise.resolve(),
    }),
    shorts: createList(`${page.id}/shorts`, {
      items: () => shorts.value,
      context: { ...context, shorts: true },
      hasMore: () => nextShorts.value !== null,
      async more() {
        const next = await nextShorts.value.getContinuation().catch(fail)
        if (page.signal.aborted) return
        nextShorts.value = next.has_continuation ? next : null
        shorts.value = shorts.value.concat(parseShorts(next))
      },
    }),
  }
  load()

  return {
    state() {
      const { tab, counts } = status
      const hasShorts = feed.value !== null && hasHashtagShortsTab(feed.value)
      return {
        title: `#${hashtag}`,
        details: [counts.videoCount !== null && videosText(counts.videoCount), counts.channelCount !== null && channelsText(counts.channelCount)].filter(Boolean).join(' • '),
        tabs: hasShorts
          ? [{ id: 'videos', label: t('Global.Videos'), icon: 'video' }, { id: 'shorts', label: t('Global.Shorts'), icon: 'clapperboard' }]
          : [],
        tab,
        loading: tab === 'shorts' ? status.shortsLoading : status.loading,
        error: status.unsupported ? unsupportedMessage() : (tab === 'shorts' ? status.shortsFailed : status.failed) ? t('Hashtag.Load Error') : null,
        canRetry: !status.unsupported,
        empty: t('Hashtag.This hashtag does not currently have any videos'),
        list: listInfo(lists[tab]),
      }
    },
    /** @param {'videos' | 'shorts'} tab */
    selectTab(tab) {
      status.tab = tab
      if (tab === 'shorts') loadShorts()
    },
    retry: () => status.tab === 'shorts' ? loadShorts() : load(),
  }
}
