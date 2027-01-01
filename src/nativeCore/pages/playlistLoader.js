// @ts-check
// Loads YouTube playlists page by page from the local API or an Invidious
// server, like the playlist page of the other apps.
import { computed, onScopeDispose, ref, shallowReactive, shallowRef } from 'vue'
import { getDataScope } from '../../datastores/handlers/dataScope.js'
import store from '../../renderer/store/index'
import { usesInvidiousApi } from '../../apiBackends'
import { invidiousFallbackSignal, requestLocalWithFallback } from '../../renderer/helpers/api/fallback'
import { invidiousGetPlaylistInfo, youtubeImageUrlToInvidious } from '../../renderer/helpers/api/invidious'
import { hasMoreInvidiousPlaylistPages, mergeInvidiousPlaylistVideos } from '../../renderer/helpers/api/invidious-playlists'
import {
  extractLocalCacheablePlaylistContinuation,
  getLocalPlaylist,
  getLocalPlaylistChannelName,
  getLocalPlaylistContinuation,
  getLocalShowSeason,
  getOriginalChannelName,
  isLocalPlaylistAlertError,
  parseIndexedPlaylistPage,
  parseLocalPlaylistPage,
} from '../../renderer/helpers/api/local'
import { saveIndexedPlaylist } from '../../renderer/helpers/channelIndex'
import { extractNumberFromString, parseViewCountText } from '../../renderer/helpers/feed-metadata.js'
import { parseLocalPlaylistLastUpdated, updatePlaylistBookmarkMetadata } from '../../renderer/helpers/playlist-bookmarks'
import { parseInRequestLanguage } from '../../renderer/helpers/youtube-text'
import { showInvidiousFallbackToast } from '../../renderer/helpers/utils'
import { t } from '../format/text.js'

const PAGE_SIZE = 100
const INDEX_SAVE_DELAY_MS = 1500

/** @param {unknown} error @returns {null} */
function reportNull(error) {
  console.error(error)
  return null
}

/**
 * @param {{ id: string, show: () => boolean, season: () => string, incognito: boolean, onSeason: () => void }} options
 *   `onSeason` runs once the videos of another season replace the listed ones
 */
export function createPlaylistLoader({ id, show, season, incognito, onSeason }) {
  const info = shallowReactive({
    title: '',
    description: '',
    thumbnail: '',
    firstVideoId: '',
    viewCount: /** @type {number | null} */ (null),
    videoCount: 0,
    /** The date as YouTube writes it, or the time an Invidious server tells. */
    updatedText: '',
    updatedAt: /** @type {number | null} */ (null),
    channelId: '',
    channelName: '',
    channelThumbnail: '',
    hidesUnavailable: false,
  })
  const status = shallowReactive({
    loading: true,
    error: /** @type {{ message: string, retryable: boolean } | null} */ (null),
    loadingMore: false,
    moreError: /** @type {string | null} */ (null),
    seasonLoading: false,
    seasonError: /** @type {string | null} */ (null),
    source: /** @type {'local' | 'invidious'} */ ('local'),
  })
  const videos = shallowRef(/** @type {any[]} */ ([]))
  const seasons = shallowRef(/** @type {{ season: string, title: string, params: string }[]} */ ([]))
  const listedSeason = ref('')
  const continuation = shallowRef(/** @type {any} */ (null))
  const nextInvidiousPage = ref(/** @type {number | null} */ (null))
  /** The entries that YouTube listed so far, also those that cannot be shown. */
  let listedCount = 0
  let seasonsRequested = false
  let generation = 0
  /** @type {any[]} what the channel index keeps, with the members-only videos that the page leaves out */
  let indexed = []
  let indexSaved = false
  /** @type {{ args: Parameters<typeof saveIndexedPlaylist>, timer: ReturnType<typeof setTimeout> } | null} */
  let pendingIndexSave = null
  let bookmarkSave = Promise.resolve()

  const hasMore = computed(() => status.source === 'invidious' ? nextInvidiousPage.value !== null : continuation.value !== null)
  const backend = () => ({ backend: store.getters.getBackendPreference, fallback: store.getters.getBackendFallback })
  const findSeason = () => seasons.value.find(entry => entry.season === season())

  function flushIndexSave() {
    if (pendingIndexSave === null) return
    const { args, timer } = pendingIndexSave
    pendingIndexSave = null
    clearTimeout(timer)
    saveIndexedPlaylist(...args)
  }

  /**
   * Saves the videos loaded so far to the channel index. Uploads lists and
   * mixes are not playlists of the channel's Playlists tab.
   * @param {any[]} list
   * @param {boolean} complete
   */
  function saveToIndex(list, complete) {
    if (incognito || !store.getters.getSaveChannelData || /^(UU|RD|LL$|WL$)/.test(id)) return
    clearTimeout(pendingIndexSave?.timer)
    /** @type {any} */
    const args = [id, info.channelId || null, list, complete, info.videoCount]
    // Each save sends the whole list, so pages loaded back to back save once they stop.
    if (complete || !indexSaved) {
      pendingIndexSave = null
      indexSaved = true;
      /** @type {any} */ (saveIndexedPlaylist)(...args)
    } else {
      pendingIndexSave = { args, timer: setTimeout(flushIndexSave, INDEX_SAVE_DELAY_MS) }
    }
  }

  /** Keeps a saved playlist's title, thumbnail and count as they are now. */
  function refreshBookmark() {
    const metadata = bookmarkDetails()
    const scope = getDataScope()
    // The original owner name can arrive while an earlier save still runs, and each compares against the one before.
    const save = bookmarkSave.then(async () => {
      if (getDataScope() !== scope) return
      const bookmark = store.getters.getPlaylistBookmark(id)
      if (bookmark == null) return
      const updated = updatePlaylistBookmarkMetadata(bookmark, metadata)
      if (updated !== bookmark) await store.dispatch('savePlaylistBookmark', updated)
    })
    bookmarkSave = save.catch(error => console.error(error))
    return bookmarkSave
  }

  function bookmarkDetails() {
    return {
      title: info.title,
      description: info.description,
      thumbnailUrl: info.thumbnail || (info.firstVideoId ? `https://i.ytimg.com/vi/${info.firstVideoId}/mqdefault.jpg` : null),
      videoCount: info.videoCount,
      uploaderId: info.channelId || id,
      uploaderName: info.channelName || info.title,
      uploaderAvatar: info.channelThumbnail,
      updatedAt: info.updatedAt,
      isShow: show(),
    }
  }

  /**
   * A season's episodes have no position in the playlist and no byline, so
   * they name the show's channel, and the watch page finds them by their video.
   * @param {any} result
   * @param {number} offset
   */
  function parsePage(result, offset) {
    if (listedSeason.value === '') return parseInRequestLanguage(result, () => parseLocalPlaylistPage(result.items, offset))
    return parseInRequestLanguage(result, () => parseLocalPlaylistPage(result.items, null)).map((/** @type {any} */ video) =>
      video.author == null && video.authorId == null ? { ...video, author: info.channelName || undefined, authorId: info.channelId || null } : video)
  }

  /** @param {any} result */
  function indexPage(result) {
    if (listedSeason.value !== '') return
    indexed = indexed.concat(parseInRequestLanguage(result, () => parseIndexedPlaylistPage(result.items)))
    saveToIndex(indexed, !result.has_continuation)
  }

  /** @param {any} result */
  function continueFirstPage(result) {
    if (!result.has_continuation) return
    continuation.value = result
    // Fills the first page when entries that cannot be played were left out.
    if (videos.value.length < PAGE_SIZE && listedCount < info.videoCount) loadMore()
  }

  /** @param {unknown} error */
  function fail(error) {
    const missing = /** @type {any} */ (error)?.message?.includes('This playlist type is unviewable') || isLocalPlaylistAlertError(error) ||
    /** @type {any} */ (error)?.message?.includes('Could not extract playlistSidebarRenderer')
    status.loading = false
    status.error = {
      message: missing ? t("User Playlists['This playlist is private or does not exist.']") : t("User Playlists.SinglePlaylistView['This playlist could not be loaded.']"),
      retryable: !missing,
    }
    return missing
  }

  /** @param {() => boolean} isCurrent @param {boolean} [isFallback] */
  async function loadLocal(isCurrent, isFallback = false) {
    try {
      seasonsRequested = show()
      // Without its seasons, a show is still a playlist.
      const showRequest = seasonsRequested ? getLocalShowSeason(id).catch(reportNull) : null
      const [result, showResult] = /** @type {any[]} */ (await Promise.all([
        requestLocalWithFallback(backend(), undefined, (/** @type {any} */ signal) => getLocalPlaylist(id, signal)),
        showRequest,
      ]))
      if (!isCurrent()) return
      seasons.value = showResult?.seasons ?? []
      if (showResult == null) seasonsRequested = false
      const requested = findSeason()
      const list = /** @type {any} */ (requested ? await getLocalShowSeason(id, requested.params) : { playlist: result }).playlist
      if (!isCurrent()) return
      listedSeason.value = requested?.season ?? ''
      const channelName = getLocalPlaylistChannelName(result.info)
      info.channelName = channelName ?? ''
      info.channelId = result.info.author?.id ?? ''
      const page = parsePage(list, 0)
      listedCount = list.items.length
      const updated = result.info.last_updated
      Object.assign(info, {
        title: result.info.title,
        description: result.info.description ?? '',
        firstVideoId: page[0]?.videoId ?? '',
        thumbnail: result.info.thumbnails[0]?.url ?? '',
        viewCount: parseInRequestLanguage(result, () => parseViewCountText(result.info.views)),
        videoCount: extractNumberFromString(result.info.total_items),
        // YouTube.js names a missing date N/A.
        updatedText: updated && updated !== 'N/A' ? updated : '',
        channelThumbnail: result.info.author?.best_thumbnail?.url ?? '',
        // The menu item's text is translated, but its parameters aren't.
        hidesUnavailable: result.menu?.items?.some((/** @type {any} */ item) => item.text === 'Show unavailable videos' ||
          ['wgYCCAA%3D', 'wgYCCAA='].includes(item.endpoint?.payload?.params)) === true,
      })
      info.updatedAt = parseInRequestLanguage(result, () => parseLocalPlaylistLastUpdated(info.updatedText))
      status.source = 'local'
      keepOwnerDetails(channelName, isCurrent)
      videos.value = page
      indexed = []
      indexPage(list)
      await refreshBookmark()
      if (!isCurrent()) return
      continueFirstPage(list)
      status.loading = false
      reconcileSeason()
    } catch (error) {
      if (!isCurrent()) return
      console.error(error)
      const missing = fail(error)
      if (!missing && !isFallback && store.getters.getBackendPreference === 'local' && store.getters.getBackendFallback) {
        status.loading = true
        status.error = null
        await loadInvidious(isCurrent, true)
      }
    }
  }

  /** @param {string | undefined} channelName @param {() => boolean} isCurrent */
  function keepOwnerDetails(channelName, isCurrent) {
    // YouTube translates the owner's name. The original one comes from the channel's feed.
    const original = store.getters.getAvoidTranslation === 'entire_app'
    const { channelId } = info
    store.dispatch('updateSubscriptionDetails', { channelThumbnailUrl: info.channelThumbnail, channelName: original ? undefined : channelName, channelId })
    if (!original || !channelId) return
    getOriginalChannelName(channelId).then((/** @type {string | null} */ name) => {
      if (!name || !isCurrent()) return
      info.channelName = name
      store.dispatch('updateSubscriptionDetails', { channelId, channelName: name })
      refreshBookmark()
    })
  }

  /** @param {() => boolean} isCurrent @param {boolean} [isFallback] */
  async function loadInvidious(isCurrent, isFallback = false) {
    try {
      const result = await invidiousGetPlaylistInfo(id, undefined, invidiousFallbackSignal(backend()))
      if (!isCurrent()) return
      const avatar = result.authorThumbnails.at(-1)?.url ?? null
      Object.assign(info, {
        title: result.title,
        description: result.description ?? '',
        firstVideoId: result.videos[0]?.videoId ?? '',
        thumbnail: '',
        viewCount: result.viewCount ?? null,
        videoCount: result.videoCount,
        updatedText: '',
        updatedAt: result.updated == null ? null : result.updated * 1000,
        channelId: result.authorId ?? '',
        channelName: result.author ?? '',
        channelThumbnail: youtubeImageUrlToInvidious(/** @type {any} */ (avatar)) ?? '',
        hidesUnavailable: false,
      })
      status.source = 'invidious'
      store.dispatch('updateSubscriptionDetails', { channelThumbnailUrl: avatar, channelName: info.channelName, channelId: info.channelId })
      videos.value = result.videos
      await refreshBookmark()
      if (!isCurrent()) return
      const more = hasMoreInvidiousPlaylistPages(result.videoCount, 1, result.videos.length, result.pageVideoCount)
      nextInvidiousPage.value = more ? 2 : null
      saveToIndex(result.videos, !more)
      status.loading = false
    } catch (error) {
      if (!isCurrent()) return
      console.error(error)
      const missing = fail(error)
      if (!missing && !isFallback && process.env.SUPPORTS_LOCAL_API && usesInvidiousApi(store.getters.getBackendPreference) && store.getters.getBackendFallback) {
        showInvidiousFallbackToast(store.getters.getBackendPreference)
        status.loading = true
        status.error = null
        await loadLocal(isCurrent, true)
      }
    }
  }

  function load() {
    const current = ++generation
    flushIndexSave()
    Object.assign(status, { loading: true, error: null, loadingMore: false, moreError: null, seasonLoading: false, seasonError: null })
    loadingMore = null
    videos.value = []
    continuation.value = null
    nextInvidiousPage.value = null
    seasons.value = []
    listedSeason.value = ''
    listedCount = 0
    indexSaved = false
    const isCurrent = () => current === generation
    return process.env.SUPPORTS_LOCAL_API && !usesInvidiousApi(store.getters.getBackendPreference) ? loadLocal(isCurrent) : loadInvidious(isCurrent)
  }

  /** @type {Promise<void> | null} */
  let loadingMore = null
  function loadMore() {
    if (!hasMore.value) return Promise.resolve()
    const current = generation
    if (loadingMore) return loadingMore
    loadingMore = loadNextPages(() => current === generation)
    return loadingMore
  }

  /** @param {() => boolean} isCurrent */
  async function loadNextPages(isCurrent) {
    status.loadingMore = true
    status.moreError = null
    try {
      if (status.source === 'invidious') await loadNextInvidiousPage(isCurrent)
      else await loadNextLocalPages(isCurrent)
    } catch (error) {
      if (!isCurrent()) return
      console.error(error)
      status.moreError = t("User Playlists.SinglePlaylistView['More videos could not be loaded.']")
    } finally {
      // Another season can be loading its own pages by now.
      if (isCurrent()) {
        // First, as sorting and searching ask for the next page once the status changes.
        loadingMore = null
        status.loadingMore = false
      }
    }
  }

  /** Continues past pages that only have entries that cannot be shown. @param {() => boolean} isCurrent */
  async function loadNextLocalPages(isCurrent) {
    let shown = 0
    while (continuation.value !== null) {
      const result = /** @type {any} */ (await getLocalPlaylistContinuation(continuation.value))
      if (!isCurrent()) return
      if (!result) {
        continuation.value = null
        return
      }
      const page = parsePage(result, listedCount)
      listedCount += result.items.length
      videos.value = videos.value.concat(page)
      indexPage(result)
      continuation.value = result.has_continuation ? result : null
      shown += page.length
      // A playlist without a known count, such as a mix, loads one page at a time.
      if (shown >= PAGE_SIZE || !(listedCount < info.videoCount)) return
    }
  }

  /** @param {() => boolean} isCurrent */
  async function loadNextInvidiousPage(isCurrent) {
    const page = nextInvidiousPage.value
    if (page === null) return
    const result = await invidiousGetPlaylistInfo(id, page)
    if (!isCurrent()) return
    const merged = mergeInvidiousPlaylistVideos(videos.value, result.videos)
    videos.value = merged
    info.firstVideoId ||= /** @type {any} */ (merged[0])?.videoId ?? ''
    const more = hasMoreInvidiousPlaylistPages(info.videoCount, page, merged.length, result.pageVideoCount)
    nextInvidiousPage.value = more ? page + 1 : null
    saveToIndex(merged, !more)
  }

  /** Lists the episodes of the season that the page names, or the whole playlist. */
  async function listSeason() {
    const requested = findSeason()
    const current = ++generation
    const isCurrent = () => current === generation
    flushIndexSave()
    listedSeason.value = requested?.season ?? ''
    videos.value = []
    continuation.value = null
    listedCount = 0
    indexed = []
    indexSaved = false
    loadingMore = null
    Object.assign(status, { loadingMore: false, moreError: null, seasonError: null, seasonLoading: true })
    onSeason()
    try {
      const result = /** @type {any} */ (requested ? /** @type {any} */ (await getLocalShowSeason(id, requested.params)).playlist : await getLocalPlaylist(id))
      if (!isCurrent()) return
      videos.value = parsePage(result, 0)
      listedCount = result.items.length
      indexPage(result)
      continueFirstPage(result)
    } catch (error) {
      if (!isCurrent()) return
      console.error(error)
      status.seasonError = requested ? t('Playlist.Season Load Failed') : t("User Playlists.SinglePlaylistView['This playlist could not be loaded.']")
    } finally {
      if (isCurrent()) status.seasonLoading = false
    }
  }

  /** Lists the season that the page names now, after loading the seasons when a link opened the playlist again as a show. */
  async function reconcileSeason() {
    if (status.loading || status.error || status.source !== 'local') return
    if (show() && !seasonsRequested) {
      seasonsRequested = true
      const current = generation
      try {
        const result = /** @type {any} */ (await getLocalShowSeason(id))
        if (current !== generation) return
        seasons.value = result.seasons
        // A saved playlist opened as a show reopens as one.
        refreshBookmark()
      } catch (error) {
        console.error(error)
        if (current === generation) seasonsRequested = false
        return
      }
    }
    if ((findSeason()?.season ?? '') !== listedSeason.value || status.seasonError) await listSeason()
  }

  onScopeDispose(() => {
    generation++
    flushIndexSave()
  })

  return {
    info,
    status,
    videos,
    seasons,
    listedSeason,
    hasMore,
    load,
    loadMore,
    listSeason,
    reconcileSeason,
    bookmarkDetails,
    listedCount: () => status.source === 'local' ? listedCount : videos.value.length,
    /** What the watch page continues the list with. */
    continuationForWatch: () => ({
      fetchedLocalPlaylistItemCount: listedCount,
      continuationData: continuation.value ? extractLocalCacheablePlaylistContinuation(continuation.value) : null,
      nextInvidiousPage: nextInvidiousPage.value,
    }),
  }
}
