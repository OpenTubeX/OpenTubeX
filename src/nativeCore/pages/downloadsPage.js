// @ts-check
// The list of downloads: the running ones, the queue, and the finished ones with their filters.
import { computed, reactive, ref, watch } from 'vue'
import store from '../../renderer/store/index'
import { downloadFormats, downloadSortOrders, filterCompletedDownloads } from '../../renderer/helpers/downloadFilters'
import { addDownloadsToPlaylist, canSaveDownloadInPlaylist, downloadLinkSwipeAction } from '../../renderer/helpers/downloadLinkSwipes'
import { canRemoveDownloadFiles, hasDownloadFiles } from '../../renderer/helpers/downloadRemoval'
import { downloadStartFailedMessage } from '../../renderer/helpers/downloadErrors'
import { canPlayDownload, downloadQueueVideos, playDownloadedFile, playDownloadsInOrder, refreshDownloadRecords } from '../../renderer/helpers/downloadPlayback'
import { useRowSelection } from '../../renderer/composables/useRowSelection'
import { formatBytes } from '../../renderer/helpers/fileSize'
import { isHistoryEntryWatched } from '../../renderer/helpers/history'
import { removeWatchedVideoNotifications } from '../../renderer/helpers/notificationHistory'
import { downloadSwipeAction, queueSwipeAction } from '../../renderer/helpers/videoSwipeActions'
import { ytDlp } from '../../renderer/helpers/ytDlp'
import { ERROR_TOAST_ICON } from '../../renderer/helpers/utils'
import { ask, openPage, openSheet } from '../actions/effects.js'
import { removeDownloadsQuestion } from '../actions/menus.js'
import { showError, showToast } from '../actions/toasts.js'
import {
  canRetryDownload,
  formatDownload,
  isPaused,
  isUnfinished,
  isWaiting,
} from '../format/downloads.js'
import { routeText } from '../format/routes.js'
import { locale, t } from '../format/text.js'
import { createList, listInfo } from '../lists.js'

/** @typedef {import('../actions/effects.js').Effect} Effect */

const PERIODS = ['', 'week', 'month', 'year']

/** @param {number[]} [ids] only these, or all */
export const refreshDownloads = ids => refreshDownloadRecords(ytDlp, store, ids)

const fileNotFound = () => showError(t('Downloads.File Not Found'))

/** @param {number} id */
export const findDownload = id => store.getters.getYtDlpDownloads[id]

/** Downloads whose retry is starting. */
const retrying = reactive(new Set())

/** @param {any} download */
export async function retryDownload(download) {
  if (retrying.has(download.id)) return
  retrying.add(download.id)
  const payload = download.retryPayload
    ? JSON.parse(JSON.stringify(download.retryPayload))
    : {
        videoId: download.videoId,
        playlistId: download.playlistId,
        isPlaylist: Boolean(download.playlistId),
        title: download.title,
        thumbnail: download.thumbnail,
        mode: download.mode,
        template: download.template,
      }
  /** @type {any} */
  let result = null
  try {
    result = await ytDlp.ytDlpDownload(payload, download.id)
  } catch (error) {
    console.error('Could not retry download', error)
  } finally {
    retrying.delete(download.id)
  }
  if (result == null || !('id' in result)) showError(downloadStartFailedMessage(result, payload.customArgs, store.getters.getYtDlpDownloadCustomArgs, t))
  else if (result.id !== download.id) await clearDownloads([download.id])
}

/** Takes downloads off the list, which keeps their files. @param {number[]} ids */
export async function clearDownloads(ids) {
  if (!await ytDlp.ytDlpClearDownloads(ids)) showError(t('Settings.Storage Settings.Cleanup Failed'))
}

/** @param {any} download @returns {Promise<Effect | null>} */
export async function playDownload(download) {
  /** @type {Effect | null} */
  let effect = null
  await playDownloadedFile(download.id, null, {
    refreshDownloads,
    playNative: (/** @type {number} */ id, /** @type {string} */ path) => ytDlp.ytDlpPlayDownload(id, path),
    navigate: (/** @type {any} */ route) => {
      effect = openPage(route, { title: download.title, thumbnail: download.thumbnail ?? null })
    },
    fileNotFound,
  })
  return effect
}

/** @param {any[]} downloads @returns {Promise<Effect | null>} */
async function playDownloads(downloads) {
  /** @type {Effect | null} */
  let effect = null
  await playDownloadsInOrder(downloads.map(({ id }) => id), {
    store,
    refreshDownloads,
    toFullPath: (/** @type {any} */ route) => /** @type {string} */ (routeText(route)),
    navigate: (/** @type {any} */ route, /** @type {any} */ video) => {
      effect = openPage(route, { title: video.title, thumbnail: video.thumbnail ?? null })
    },
    fileNotFound,
  })
  return effect
}

/** @param {any[]} downloads @param {boolean} [playNext] */
async function queueDownloads(downloads, playNext = false) {
  const records = new Map((await refreshDownloads(downloads.map(({ id }) => id))).map((/** @type {any} */ record) => [record.id, record]))
  /** @type {any[]} */
  const videos = downloads.flatMap(({ id }) => records.has(id) ? downloadQueueVideos(records.get(id)) : [])
  if (videos.length === 0) {
    fileNotFound()
    return
  }
  store.commit('addVideosToWatchQueue', { videos, playNext })
  const message = downloads.length > 1
    ? t('Search Bar.Videos Added to Queue', { count: videos.length }, videos.length)
    : playNext ? t('Video.Added to Play Next') : t('Video.Added to Queue')
  showToast({ message, icon: ['fas', 'queue'] })
}

/** @param {any} download @param {string} action */
const linkSwipe = (download, action) => downloadLinkSwipeAction(action, download, /** @type {any} */ (t), videos => videos.length === 1
  // Like the cards of videos
  ? openSheet('saveToPlaylist', { video: videos[0] })
  : store.dispatch('showAddToPlaylistPromptForManyVideos', { videos }))

/** @param {any} download @param {'ytDlpShareDownload' | 'ytDlpOpenDownload'} method */
async function handOver(download, method) {
  if (await ytDlp[method](download.id)) return
  await refreshDownloads([download.id])
  fileNotFound()
}

/**
 * The menu of a row.
 * @param {any} download
 * @param {{ index: number, count: number }} place in the queue
 * @param {() => Promise<Effect | null>} playFromHere
 */
function menuItems(download, { index, count }, playFromHere) {
  const move = (/** @type {number} */ offset) => ytDlp.ytDlpControlDownload(download.id, 'move', offset)
  const items = [{ label: t('Channel.About.Details'), icon: ['fas', 'circle-info'], run: () => /** @type {any} */ (openSheet('downloadDetails', { id: download.id })) }]
  const log = download.hasLog === true ? [{ label: t('Downloads.Log.Show'), icon: ['fas', 'terminal'], run: () => /** @type {any} */ (openSheet('downloadLog', { id: download.id })) }] : []
  if (isUnfinished(download)) {
    if (isWaiting(download)) {
      items.push(
        /** @type {any} */ ({ label: t('Downloads.Move Earlier'), icon: ['fas', 'arrow-up'], enabled: index > 0, run: () => move(-1) }),
        /** @type {any} */ ({ label: t('Downloads.Move Later'), icon: ['fas', 'arrow-down'], enabled: index < count - 1, run: () => move(1) })
      )
    }
    return [...items, ...log, { label: t('Downloads.Cancel Download'), icon: ['fas', 'xmark'], run: () => ytDlp.ytDlpCancelDownload(download.id) }]
  }
  const playable = canPlayDownload(download)
  if (playable && canRetryDownload(download)) items.push(/** @type {any} */ ({ label: t('Downloads.Retry Download'), icon: ['fas', 'arrows-rotate'], enabled: !retrying.has(download.id), run: () => retryDownload(download) }))
  if (playable) {
    items.push(
      /** @type {any} */ ({ label: t('Downloads.Play From Here'), icon: ['fas', 'queue'], run: playFromHere }),
      /** @type {any} */ ({ label: t('Video.Add to Queue'), icon: ['fas', 'add-to-queue'], run: () => queueDownloads([download]) })
    )
  }
  if (canSaveDownloadInPlaylist(download)) items.push(/** @type {any} */ ({ label: t('User Playlists.Add to Playlist'), icon: ['fac', 'playlist-add'], run: () => linkSwipe(download, 'addToPlaylist')?.run() }))
  if (hasDownloadFiles(download)) {
    items.push(
      /** @type {any} */ ({ label: t('Downloads.Share'), icon: ['fas', 'share-nodes'], run: () => handOver(download, 'ytDlpShareDownload') }),
      /** @type {any} */ ({ label: t('Downloads.Open With'), icon: ['fas', 'arrow-up-right-from-square'], run: () => handOver(download, 'ytDlpOpenDownload') })
    )
    if (canRemoveDownloadFiles(download)) items.push(/** @type {any} */ ({ label: t('Downloads.Remove File'), icon: ['fas', 'trash'], run: () => removeDownloadsQuestion([download]) }))
  }
  return [...items, ...log, { label: t('Downloads.Clear From List'), icon: ['fas', 'xmark'], run: () => clearDownloads([download.id]) }]
}

/** Marks all videos of a download as watched, or as unwatched when they are. @param {any} download @param {boolean} fully */
function watchedSwipe(download, fully) {
  /** @type {any[]} */
  const videos = downloadQueueVideos(download)
  if (videos.length === 0) return null
  // A file's own duration, as the history's can change before the swipe runs.
  const durations = new Map(videos.map(video => [video.videoId, video.lengthSeconds ?? download.files.find((/** @type {any} */ file) => file.videoId === video.videoId)?.duration]))
  const entryOf = (/** @type {any} */ video) => {
    const history = store.getters.getHistoryCacheById[video.videoId]
    const { route, ...entry } = { ...video, ...history }
    return { ...entry, lengthSeconds: durations.get(video.videoId) ?? history?.lengthSeconds }
  }
  const watched = videos.map(entryOf).every(entry => isHistoryEntryWatched(entry))
  const hasLength = (/** @type {any} */ entry) => Number.isFinite(entry.lengthSeconds) && entry.lengthSeconds > 0
  if (!watched && fully && !videos.map(entryOf).every(hasLength)) return null
  return {
    label: watched ? t('Video.Unmark As Watched') : fully ? t('Video.Mark As Fully Watched') : t('Video.Mark As Watched'),
    icon: ['fas', watched ? 'eye-slash' : fully ? 'flag-checkered' : 'eye'],
    undo: watched,
    async run() {
      const failed = () => showToast({ message: t('Video.History could not be updated'), icon: ERROR_TOAST_ICON })
      try {
        await store.dispatch('ensureHistoryEntries', videos.map(video => video.videoId))
      } catch (error) {
        // Records built without the stored ones would replace their details.
        console.error(error)
        failed()
        return
      }
      let saved = true
      for (const video of videos) {
        const entry = entryOf(video)
        if (!watched && fully && !hasLength(entry)) {
          saved = false
          continue
        }
        const done = watched && store.getters.getWatchedPercentageThreshold === 0
          ? await store.dispatch('removeFromHistory', entry.videoId)
          : await store.dispatch('updateHistory', {
              record: { ...entry, isWatched: !watched, type: 'video', watchProgress: !watched && fully ? entry.lengthSeconds : entry.watchProgress ?? 0, timeWatched: entry.timeWatched ?? Date.now() },
              // Marking it fully watched sets the progress even when it already equals the length.
              explicitFields: !watched && fully ? ['watchProgress'] : [],
            })
        if (done === false) saved = false
        else if (!watched) removeWatchedVideoNotifications([entry.videoId])
      }
      if (!saved) failed()
    },
  }
}

/** @param {any} download @param {'left' | 'right'} direction */
function swipeItem(download, direction) {
  const { getters } = store
  const action = direction === 'left' ? getters.getThumbnailLeftSwipeAction : getters.getThumbnailRightSwipeAction
  if (action === 'download') {
    if (!isUnfinished(download) && !hasDownloadFiles(download)) return null
    return downloadSwipeAction(download, {
      t: /** @type {any} */ (t),
      cancel: () => ytDlp.ytDlpCancelDownload(download.id),
      remove: () => /** @type {any} */ (removeDownloadsQuestion([download])),
    })
  }
  const linkAction = linkSwipe(download, action)
  if (linkAction || !canPlayDownload(download)) return linkAction
  if (action === 'addToQueue' || action === 'playNext') {
    return queueSwipeAction(action, downloadQueueVideos(download), getters.getWatchQueue, {
      t: /** @type {any} */ (t),
      commit: store.commit,
      add: (/** @type {boolean} */ playNext) => queueDownloads([download], playNext),
    })
  }
  return action === 'history' || action === 'markAsFullySeen' ? watchedSwipe(download, action === 'markAsFullySeen') : null
}

/** @param {unknown} _input @param {{ id: string }} page */
export function createDownloadsPage(_input, page) {
  const filter = reactive({ query: '', format: '', period: '', sort: 'date-desc' })
  const refreshing = ref(true)
  // A list keeps its array while only other downloads progress.
  const keepUnchanged = (/** @type {any[] | undefined} */ previous, /** @type {any[]} */ next) =>
    previous?.length === next.length && next.every((download, index) => download === previous[index]) ? previous : next
  // Progress replaces a download under its key, so they are only sorted again when one is added or removed.
  const newestFirst = computed(() => Object.keys(store.getters.getYtDlpDownloads).toSorted((a, b) => Number(b) - Number(a)))
  const downloads = computed(() => {
    /** @type {Record<string, any>} */
    const records = store.getters.getYtDlpDownloads
    return newestFirst.value.map(id => records[id])
  })
  const waiting = computed(() => downloads.value.filter(isWaiting).toSorted((a, b) => (a.queuePosition ?? a.id) - (b.queuePosition ?? b.id)))
  const active = computed(() => downloads.value.filter(download => isUnfinished(download) && !isWaiting(download)))
  const canceled = computed(previous => keepUnchanged(/** @type {any} */ (previous), downloads.value.filter(download => download.status === 'cancelled')))
  const completed = computed(previous => keepUnchanged(/** @type {any} */ (previous), downloads.value.filter(download => download.status === 'completed')))
  const otherFinished = computed(() => downloads.value.filter(download => !isUnfinished(download) && !['cancelled', 'completed'].includes(download.status)))
  const shownCompleted = computed(() => filterCompletedDownloads(completed.value, { ...filter, locale: locale() }))
  const shownFinished = computed(() => [...shownCompleted.value, ...otherFinished.value])
  watch(() => completed.value.length === 0, none => { if (none) Object.assign(filter, { query: '', format: '', period: '', sort: 'date-desc' }) })

  // Files can be deleted while the page is closed.
  refreshDownloads().catch((/** @type {unknown} */ error) => console.warn('Could not refresh the downloads', error)).finally(() => { refreshing.value = false })
  watch(() => downloads.value.filter(download => download.status === 'completed' && download.sizeBytes === undefined).map(download => download.id).join(), ids => {
    if (ids) refreshDownloads(ids.split(',').map(Number)).catch((/** @type {unknown} */ error) => console.warn('Could not refresh download sizes', error))
  })

  const selecting = ref(false)
  const { selectedIds, allShownSelected, clearSelection, toggleAllShown, toggleRow } = useRowSelection(() => shownFinished.value.map(download => download.id))
  // Only what the filters show counts as selected, so that nothing out of sight is removed.
  const selected = computed(() => selecting.value ? shownFinished.value.filter(download => selectedIds.value.has(download.id)) : [])
  const countText = () => t('Profile.{number} selected', { number: selected.value.length })
  /** @param {boolean} isSelecting */
  function setSelecting(isSelecting) {
    selecting.value = isSelecting
    clearSelection()
  }
  // Once the selected downloads left the list, such as after removing them, the others get their actions back.
  watch(() => {
    const finished = [...completed.value, ...otherFinished.value]
    return finished.length === 0 || (selectedIds.value.size > 0 && !finished.some(download => selectedIds.value.has(download.id)))
  }, gone => { if (gone) setSelecting(false) })

  function selection() {
    const isAny = (/** @type {(download: any) => boolean} */ can) => selected.value.some(can)
    return {
      text: countText(),
      all: allShownSelected.value === true ? 'on' : allShownSelected.value === 'mixed' ? 'mixed' : 'off',
      actions: [
        !store.getters.getHidePlaylists && { id: 'playlist', label: t('User Playlists.Add to Playlist'), icon: 'playlist-add', enabled: isAny(canSaveDownloadInPlaylist) },
        { id: 'remove', label: t('Downloads.Remove Files'), icon: 'trash', enabled: isAny(canRemoveDownloadFiles) },
        { id: 'queue', label: t('Video.Add to Queue'), icon: 'add-to-queue', enabled: isAny(canPlayDownload) },
        { id: 'clear', label: t('Downloads.Clear From List'), icon: 'xmark', enabled: selected.value.length > 0 },
      ].filter(Boolean),
    }
  }

  /** @param {string} id @param {() => any[]} items @param {boolean} [isQueue] */
  const section = (id, items, isQueue = false) => createList(`${page.id}/${id}`, {
    items,
    filter: false,
    details: false,
    key: download => String(download.id),
    format: (download, _context, { key, index, count }) => formatDownload(download, {
      key,
      position: isQueue ? index + 1 : 0,
      retrying: retrying.has(download.id),
      selected: selecting.value && id === 'finished' && selectedIds.value.has(download.id),
      canMoveUp: isQueue && index > 0,
      canMoveDown: isQueue && index < count - 1,
    }),
  })
  const lists = {
    active: section('active', () => active.value),
    queue: section('queue', () => waiting.value, true),
    finished: section('finished', () => shownFinished.value),
    canceled: section('canceled', () => canceled.value),
  }
  const clearable = () => downloads.value.filter(download => ['failed', 'cancelled', 'skipped'].includes(download.status) || (download.status === 'completed' && download.availability === 'missing'))

  return {
    state() {
      const size = downloads.value.reduce((total, download) => download.availability === 'missing' ? total : total + (download.sizeBytes ?? 0), 0)
      const formats = [...new Set(completed.value.flatMap(downloadFormats))].toSorted((a, b) => a.localeCompare(b))
      const bulk = [
        // Live recordings go on.
        downloads.value.some(download => ['queued', 'preparing', 'downloading', 'processing'].includes(download.status) && download.live !== true) && { id: 'pause-all', label: t('Downloads.Pause All'), icon: 'pause' },
        downloads.value.some(isPaused) && { id: 'resume-all', label: t('Downloads.Resume All'), icon: 'play' },
        otherFinished.value.some(download => download.status === 'failed') && { id: 'retry-all', label: t('Downloads.Retry All'), icon: 'arrows-rotate' },
        clearable().length > 0 && { id: 'clear', label: t('Downloads.Clean Up List'), detail: t('Downloads.Clear Failed Canceled Skipped And Missing'), icon: 'trash' },
      ]
      return {
        enabled: store.getters.getEnableDownloads,
        refreshing: refreshing.value,
        isEmpty: downloads.value.length === 0,
        playAll: shownFinished.value.some(canPlayDownload) ? t('Downloads.Play All') : null,
        selection: selecting.value ? selection() : null,
        totalSize: size > 0 ? formatBytes(size) : null,
        actions: bulk.filter(Boolean),
        sections: [
          { id: 'active', title: t('Downloads.Downloading'), list: listInfo(lists.active) },
          { id: 'queue', title: t('Downloads.Queue'), list: listInfo(lists.queue) },
          { id: 'finished', title: t('Downloads.Downloaded'), list: listInfo(lists.finished) },
          { id: 'canceled', title: t('Downloads.Canceled'), list: listInfo(lists.canceled) },
        ].filter(({ id, list }) => (list?.count ?? 0) > 0 || (id === 'finished' && completed.value.length > 0)),
        filters: completed.value.length > 0
          ? {
              ...filter,
              formats: [{ value: '', label: t('Downloads.All Formats') }, ...formats.map(value => ({ value, label: value.toUpperCase() }))],
              periods: PERIODS.map(value => ({ value, label: periodLabel(value) })),
              sorts: downloadSortOrders(t),
              isFiltered: filter.query !== '' || filter.format !== '' || filter.period !== '',
              noMatches: shownCompleted.value.length === 0 ? t('Downloads.No Matching Downloads') : null,
            }
          : null,
      }
    },
    /** @param {Partial<typeof filter>} change */
    setFilter(change) {
      for (const name of /** @type {const} */ (['query', 'format', 'period', 'sort'])) if (change[name] !== undefined) filter[name] = change[name]
    },
    /** @param {'pause-all' | 'resume-all' | 'retry-all' | 'clear'} action */
    async bulk(action) {
      if (action === 'clear') {
        await clearDownloads(clearable().map(download => download.id))
        return
      }
      await ytDlp.ytDlpQueueAction(action)
      await refreshDownloads()
    },
    playAll: () => playDownloads(shownFinished.value),
    setSelecting,
    toggleSelected: toggleRow,
    toggleAllSelected: toggleAllShown,
    /** @param {'playlist' | 'queue' | 'clear' | 'remove'} action @returns {Promise<Effect | null>} */
    async runSelected(action) {
      const downloads = selected.value
      if (downloads.length === 0) return null
      if (action === 'playlist') await addDownloadsToPlaylist(downloads)
      if (action === 'queue') await queueDownloads(downloads)
      if (action === 'remove' && downloads.some(canRemoveDownloadFiles)) return removeDownloadsQuestion(downloads)
      if (action !== 'clear') return null
      return ask({
        title: t('Downloads.Clear From List'),
        message: [countText(), t('Downloads.Cleared Files Stay')].join('\n\n'),
        confirm: t('Downloads.Clear From List'),
        icon: 'xmark',
        destructive: true,
        method: 'downloads.clear',
        input: { ids: downloads.map(download => download.id) },
      })
    },
    /** @param {number} id */
    menu(id) {
      const download = findDownload(id)
      if (!download) return null
      const queue = waiting.value
      const index = queue.findIndex(entry => entry.id === id)
      const playFromHere = () => playDownloads(shownFinished.value.slice(shownFinished.value.findIndex(entry => entry.id === id)))
      return { title: download.title ?? '', thumbnail: download.thumbnail, actions: [], items: menuItems(download, { index, count: queue.length }, playFromHere) }
    },
    /** @param {number} id @param {'left' | 'right'} direction */
    swipe(id, direction) {
      const download = findDownload(id)
      return download ? swipeItem(download, direction) : null
    },
  }
}

/** @param {string} value */
function periodLabel(value) {
  switch (value) {
    case 'week': return t('Search Filters.Time.This Week')
    case 'month': return t('Search Filters.Time.This Month')
    case 'year': return t('Search Filters.Time.This Year')
    default: return t('Search Filters.Time.Any Time')
  }
}
