// @ts-check
// The user's playlists and saved ones, the playlist page, groups of playlists,
// and the prompts that save videos in playlists.
import { computed, ref, shallowRef, toRaw } from 'vue'
import store from '../../renderer/store/index'
import { getDataScope } from '../../datastores/handlers/dataScope.js'
import { moveItemByVisibleOffset } from '../../orderedItems'
import { needsPlaylistRepair } from '../../playlistRepair'
import { removeWatchedVideos } from '../../renderer/composables/usePlaylistItemEditing'
import { getGroupChannels } from '../../renderer/helpers/groupChannels'
import { GROUP_ICONS } from '../../renderer/helpers/groups.js'
import { filterPlaylistsBySearch, filterPlaylistsBySearchAsync, readPlaylistSearchFields } from '../../renderer/helpers/localSearch'
import { isValidPlaylistBookmark, playlistBookmarkToListData } from '../../renderer/helpers/playlist-bookmarks'
import { cancelPlaylistBookmarkRefresh, playlistBookmarkRefreshState, refreshPlaylistBookmarks } from '../../renderer/helpers/playlistBookmarkRefresh'
import { filterPlaylistsByGroup, playlistGroupKey, UNGROUPED_PLAYLIST_GROUP_ID } from '../../renderer/helpers/playlist-groups'
import { playlistKey, sortUserPlaylists, USER_PLAYLISTS_SORT_BY_OPTIONS } from '../../renderer/helpers/playlists'
import { loadPlaylistVideos } from '../../renderer/helpers/playlistTasks'
import { getTabGroupIconLabels } from '../../renderer/helpers/tabGroupIconLabels'
import { getIconForSortPreference } from '../../renderer/helpers/utils'
import { canCreateYouTubePlaylists } from '../../renderer/helpers/youtube-sync'
import { ERROR_TOAST_ICON, showToast } from '../actions/toasts.js'
import {
  addVideosToPlaylists,
  createPlaylist,
  deletePlaylist,
  playlistFailed,
  playlistNameError,
  playlistTakesVideo,
  removeDuplicates,
  savedThumbnail,
  setPlaylistInGroup,
} from '../actions/playlists.js'
import { playlistEntry } from '../actions/videos.js'
import { registerMenu } from '../actions/menus.js'
import { REPAIR_COOKIE_HINT_COUNT, repairOptions, repairStatus } from '../actions/repair.js'
import { channelThumbnail } from '../format/channelThumbnail.js'
import { iconName } from '../format/icons.js'
import { playlistDetails } from '../format/items.js'
import { formatNumber, locale, t, videosText } from '../format/text.js'
import { createList, listInfo } from '../lists.js'
import { createPlaylistPage } from '../pages/playlistPage.js'
import { definePage } from '../pages/registry.js'
import { createSearch } from '../pages/search.js'

const SORT_ORDERS = Object.values(USER_PLAYLISTS_SORT_BY_OPTIONS)

/** @param {string} order */
function sortLabel(order) {
  switch (order) {
    case USER_PLAYLISTS_SORT_BY_OPTIONS.NameAscending: return t('User Playlists.Sort By.NameAscending')
    case USER_PLAYLISTS_SORT_BY_OPTIONS.NameDescending: return t('User Playlists.Sort By.NameDescending')
    case USER_PLAYLISTS_SORT_BY_OPTIONS.LatestCreatedFirst: return t('User Playlists.Sort By.LatestCreatedFirst')
    case USER_PLAYLISTS_SORT_BY_OPTIONS.EarliestCreatedFirst: return t('User Playlists.Sort By.EarliestCreatedFirst')
    case USER_PLAYLISTS_SORT_BY_OPTIONS.LatestUpdatedFirst: return t('User Playlists.Sort By.LatestUpdatedFirst')
    case USER_PLAYLISTS_SORT_BY_OPTIONS.EarliestUpdatedFirst: return t('User Playlists.Sort By.EarliestUpdatedFirst')
    case USER_PLAYLISTS_SORT_BY_OPTIONS.LatestPlayedFirst: return t('User Playlists.Sort By.LatestPlayedFirst')
    case USER_PLAYLISTS_SORT_BY_OPTIONS.EarliestPlayedFirst: return t('User Playlists.Sort By.EarliestPlayedFirst')
    default: return t('Playlist.Sort By.Custom')
  }
}

const collator = computed(() => new Intl.Collator([locale(), 'en'], { sensitivity: 'base' }))

const allPlaylists = computed(() => /** @type {any[]} */ (sortUserPlaylists(
  [...store.getters.getAllPlaylists, ...store.getters.getPlaylistBookmarks.filter(isValidPlaylistBookmark).map(playlistBookmarkToListData)],
  store.getters.getUserPlaylistsSortBy,
  store.getters.getUserPlaylistsCustomOrder,
  collator.value,
  store.getters.getUserPlaylistsPinnedIds
)))

/** @type {(playlist: any) => string} */
const keyOf = playlist => playlistKey(playlist) ?? ''

const groupPlaylists = computed(() => filterPlaylistsByGroup(allPlaylists.value, playlistGroupKey, store.getters.getActivePlaylistGroupId, store.getters.getPlaylistGroupList))

/** The tabs of the group bar. @param {{ id: string, name: string, icon?: any }[]} groups @param {string} ungroupedId @param {string} ungroupedName */
export function groupTabs(groups, ungroupedId, ungroupedName) {
  if (groups.length === 0) return []
  return [
    { id: null, name: t('Subscription Groups.All') },
    ...groups.map(({ id, name, icon }) => ({ id, name, icon: iconName(typeof icon === 'string' ? ['fas', icon] : icon) })),
    { id: ungroupedId, name: ungroupedName },
  ]
}

/** @param {{ page: string, query?: string, matchVideos?: boolean }} input @param {{ id: string }} page */
function createOverview(input, page) {
  const query = ref(input.query ?? '')
  const matchVideos = ref(input.matchVideos === true)
  const search = createSearch({
    items: () => /** @type {any[]} */ (groupPlaylists.value),
    query: () => query.value,
    fields: playlists => readPlaylistSearchFields(playlists, matchVideos.value),
    options: () => [matchVideos.value, locale()],
    filter: (playlists, text, isCancelled) => /** @type {Promise<any[] | null>} */ (filterPlaylistsBySearchAsync(playlists, text, { matchVideos: matchVideos.value, locale: locale() }, isCancelled)),
  })
  const canReorder = () => store.getters.getUserPlaylistsSortBy === USER_PLAYLISTS_SORT_BY_OPTIONS.Custom && query.value === ''
  const list = createList(`${page.id}/playlists`, {
    items: () => search.results.value,
    filter: false,
    key: keyOf,
    context: () => ({
      page: 'other',
      playlistsPage: true,
      // Like the other apps, the page shows every playlist the user keeps.
      channelsHidden: false,
      forbiddenTitles: false,
      searchQuery: matchVideos.value ? query.value || undefined : undefined,
      rowMenu: playlist => canReorder() ? moveItems(keyOf(playlist)) : [],
    }),
  })
  return {
    state() {
      const groupId = store.getters.getActivePlaylistGroupId
      const sortBy = store.getters.getUserPlaylistsSortBy
      return {
        loading: !store.getters.getPlaylistsReady,
        query: query.value,
        matchVideos: matchVideos.value,
        searching: search.searching.value,
        sort: { value: sortBy, options: SORT_ORDERS.map(value => ({ value, label: sortLabel(value), icon: iconName(getIconForSortPreference(value)) })) },
        canReorder: canReorder(),
        canRefresh: store.getters.getPlaylistBookmarks.some(isValidPlaylistBookmark),
        refreshing: playlistBookmarkRefreshState.running,
        repair: repairStatus('playlists'),
        canRepair: store.getters.getAllPlaylists.length > 0,
        repairBusy: repairOptions().busy,
        total: allPlaylists.value.length,
        groups: groupTabs(store.getters.getPlaylistGroupList, UNGROUPED_PLAYLIST_GROUP_ID, t('User Playlists.Playlist Groups.Ungrouped')),
        groupId,
        empty: query.value !== ''
          ? { icon: 'magnifying-glass', text: t('User Playlists["Empty Search Message"]') }
          : groupId === null
            ? { icon: 'list', text: t('User Playlists["You have no playlists. Click on the create new playlist button to create a new one."]') }
            : { icon: 'folder-open', text: groupId === UNGROUPED_PLAYLIST_GROUP_ID ? t('User Playlists.Playlist Groups.No Ungrouped Playlists') : t('User Playlists.Playlist Groups.Empty Group') },
        list: listInfo(list),
      }
    },
    /** @param {{ query?: string, matchVideos?: boolean }} change */
    search(change) {
      if (change.query !== undefined) query.value = change.query
      if (change.matchVideos !== undefined) matchVideos.value = change.matchVideos
    },
  }
}

/** @param {string} id */
function moveItems(id) {
  const ids = groupPlaylists.value.map(keyOf)
  const index = ids.indexOf(id)
  const move = (/** @type {number} */ to) => () => { movePlaylist(id, to) }
  return [
    ...(index > 0
      ? [
          { label: t('User Playlists.Move Video Up'), icon: ['fas', 'arrow-up'], run: move(index - 1) },
          { label: t('User Playlists.Move Video to the Top'), icon: ['fas', 'arrow-up'], run: move(0) },
        ]
      : []),
    ...(index < ids.length - 1
      ? [
          { label: t('User Playlists.Move Video Down'), icon: ['fas', 'arrow-down'], run: move(index + 1) },
          { label: t('User Playlists.Move Video to the Bottom'), icon: ['fas', 'arrow-down'], run: move(ids.length - 1) },
        ]
      : []),
  ]
}

/**
 * Where a playlist lands. Pinned playlists stay above the others, so moves stay within them.
 * @param {string[]} ids the playlists shown
 * @param {string} id
 * @param {number} target
 * @param {Set<string>} pinnedIds
 */
function clampedPlaylistIndex(ids, id, target, pinnedIds) {
  const pinned = ids.filter(key => pinnedIds.has(key)).length
  const [first, last] = pinnedIds.has(id) ? [0, pinned - 1] : [pinned, ids.length - 1]
  return Math.min(Math.max(target, first), last)
}

/** @param {string} id @param {number} target the place among the playlists of the selected group */
async function movePlaylist(id, target) {
  const shownIds = groupPlaylists.value.map(keyOf)
  const index = shownIds.indexOf(id)
  if (index === -1) return
  const to = clampedPlaylistIndex(shownIds, id, target, new Set(store.getters.getUserPlaylistsPinnedIds))
  if (to === index) return
  // The playlists of other groups keep their order.
  await store.dispatch('updateUserPlaylistsCustomOrder', moveItemByVisibleOffset(allPlaylists.value.map(keyOf), shownIds, id, to - index))
}

/** @param {any} playlist */
function pickerThumbnail(playlist) {
  return store.getters.getThumbnailPreference === 'hidden' ? null : playlistDetails(playlist).thumbnail
}

/** The sheet that saves one video. Its order stays while it is open, so rows do not jump as playlists change. */
const savePage = definePage({
  name: 'saveSheet',
  identity: (/** @type {any} */ { video }) => video?.videoId,
  create(/** @type {{ video: any, query?: string }} */ input) {
    const query = ref('')
    const newestFirst = () => [...store.getters.getAllPlaylists]
      .sort((a, b) => (b.lastUpdatedAt ?? 0) - (a.lastUpdatedAt ?? 0)).map(playlist => playlist._id)
    const order = ref(newestFirst())
    if (!store.getters.getPlaylistsReady) {
      store.dispatch('ensurePlaylistsLoaded').then(() => { order.value = newestFirst() }, (/** @type {unknown} */ error) => console.error(error))
    }
    const { videoId } = input.video
    const playlists = computed(() => {
      const byId = new Map(store.getters.getAllPlaylists.map((/** @type {any} */ playlist) => [playlist._id, playlist]))
      const rows = order.value.flatMap(id => byId.has(id) ? [byId.get(id)] : [])
      for (const id of order.value) byId.delete(id)
      // Playlists created while the sheet is open go at the end.
      return [...rows, ...byId.values()]
    })
    const contains = (/** @type {any} */ playlist) => toRaw(playlist.videos).some((/** @type {any} */ video) => video.videoId === videoId)
    return {
      state: () => ({
        query: query.value,
        canSearch: playlists.value.length > 1,
        playlists: filterPlaylistsBySearch(playlists.value, query.value, locale()).slice(0, 300).map((/** @type {any} */ playlist) => {
          const included = contains(playlist)
          const refused = !included && !playlistTakesVideo(playlist, videoId)
          return {
            id: playlist._id,
            name: playlist.playlistName,
            thumbnail: pickerThumbnail(playlist),
            detail: refused ? t('User Playlists.YouTube Playlists Only Take YouTube Videos') : videosText(playlist.videos.length),
            included,
            disabled: refused,
          }
        }),
      }),
      search(/** @type {string} */ text) { query.value = text },
      async toggle(/** @type {string} */ id) {
        const playlist = store.getters.getPlaylist(id)
        if (!playlist) return
        const { playlistName } = playlist
        const image = savedThumbnail(input.video)
        const included = contains(playlist)
        if (!included && !playlistTakesVideo(playlist, videoId)) return
        const done = included
          ? await store.dispatch('removeVideo', { _id: id, videoId })
          // The store completes the entry in place.
          : await store.dispatch('addVideo', { _id: id, videoData: { ...input.video } })
        showToast({
          message: included
            ? done
              ? t('Video.Video has been removed from {playlistName}', { playlistName })
              : t('Video.There was a problem removing the video from {playlistName}', { playlistName })
            : done
              ? t('Video.Video has been saved to {playlistName}', { playlistName })
              : t('Video.There was a problem saving the video to {playlistName}', { playlistName }),
          image,
          icon: done ? ['fas', included ? 'trash' : 'bookmark'] : ERROR_TOAST_ICON,
        })
      },
    }
  },
})

const ADD_SORT_ORDERS = SORT_ORDERS.slice(0, 6)

/**
 * The prompt that adds several videos to several playlists, such as a copied
 * playlist, whose videos can still load while the user picks.
 */
const addPage = definePage({
  name: 'addToPlaylists',
  identity: (/** @type {any} */ { videos, playlistId, remotePlaylistId, queue, prompt }) => [playlistId, remotePlaylistId, queue, prompt, videos?.map((/** @type {any} */ video) => video.videoId)],
  create(/** @type {{ videos?: any[], playlistId?: string, remotePlaylistId?: string, title?: string, videoCount?: number, queue?: boolean, prompt?: boolean, defaults?: any }} */ input) {
    const openedAt = Date.now()
    const query = ref('')
    const matchVideos = ref(false)
    const allowDuplicates = ref(false)
    const sortBy = ref(/** @type {string} */ (USER_PLAYLISTS_SORT_BY_OPTIONS.LatestUpdatedFirst))
    const selected = ref(/** @type {string[]} */ ([]))
    const autoSelected = new Set()
    // Never changed in place. A deep ref would track every field of every video once for each playlist.
    const videos = shallowRef(/** @type {any[]} */ (input.videos ?? (input.playlistId
      ? toRaw(store.getters.getPlaylist(input.playlistId)?.videos ?? [])
      : input.queue
        ? toRaw(store.getters.getWatchQueue).filter((/** @type {any} */ video) => video.route?.path !== '/external-media')
            .map((/** @type {any} */ video) => playlistEntry(video, {}))
        : input.prompt ? toRaw(store.getters.getToBeAddedToPlaylistVideoList) : [])))
    /** @type {{ promise: Promise<any[] | null>, cancel: () => void } | null} */
    const pending = input.prompt
      ? store.getters.getToBeAddedToPlaylistPendingVideos
      : input.remotePlaylistId
        ? loadPlaylistVideos(input.remotePlaylistId, {
            icon: ['fas', 'copy'],
            message: t('User Playlists.Background Tasks.Loading videos from {playlistName}', { playlistName: input.title ?? '' }),
          })
        : null
    const loading = ref(pending !== null)
    let handedOver = false
    pending?.promise.then(loaded => {
      loading.value = false
      if (loaded) videos.value = loaded
    })
    const playlists = computed(() => sortUserPlaylists(store.getters.getAllPlaylists, sortBy.value, [], collator.value))
    const presence = computed(() => new Map(playlists.value.map(playlist => {
      const present = new Set(toRaw(playlist.videos).map((/** @type {any} */ video) => video.videoId))
      const taken = videos.value.filter(video => playlistTakesVideo(playlist, video.videoId))
      return [playlist._id, { taken: taken.length, present: taken.filter(video => present.has(video.videoId)).length }]
    })))
    const isDisabled = (/** @type {string} */ id) => {
      const counts = presence.value.get(id)
      if (!counts || videos.value.length === 0) return false
      return counts.taken === 0 || (!allowDuplicates.value && counts.present === counts.taken)
    }
    const search = createSearch({
      items: () => playlists.value,
      query: () => query.value.trim(),
      fields: list => readPlaylistSearchFields(list, matchVideos.value),
      options: () => [matchVideos.value, locale()],
      filter: (list, text, isCancelled) => filterPlaylistsBySearchAsync(list, text, { matchVideos: matchVideos.value, locale: locale() }, isCancelled),
    })
    const count = () => loading.value ? input.videoCount ?? 0 : videos.value.length
    /** Playlists created while the prompt is open are selected once. */
    const selection = () => {
      for (const { _id, createdAt } of store.getters.getAllPlaylists) {
        if (createdAt == null || createdAt < openedAt || autoSelected.has(_id)) continue
        autoSelected.add(_id)
        queueMicrotask(() => { selected.value = [...selected.value, _id] })
      }
      return selected.value.filter(id => store.getters.getPlaylist(id) != null && !isDisabled(id))
    }
    return {
      state() {
        const chosen = new Set(selection())
        const total = videos.value.length
        return {
          title: t('User Playlists.AddVideoPrompt.Select a playlist to add your N videos to', { videoCount: count() }, count()),
          loading: loading.value,
          preview: videos.value.slice(0, 3).map(video => ({ title: video.title, author: video.author ?? undefined, thumbnail: savedThumbnail(video) })),
          videoCount: count(),
          query: query.value,
          matchVideos: matchVideos.value,
          allowDuplicates: allowDuplicates.value,
          canAllowDuplicates: [...presence.value.values()].some(({ present }) => present > 0),
          selectedText: t('User Playlists.AddVideoPrompt.N playlists selected', { playlistCount: chosen.size }, chosen.size),
          selectedCount: chosen.size,
          sort: { value: sortBy.value, options: ADD_SORT_ORDERS.map(value => ({ value, label: sortLabel(value), icon: iconName(getIconForSortPreference(value)) })) },
          playlists: search.results.value.slice(0, 300).map((/** @type {any} */ playlist) => {
            const { taken = 0, present = 0 } = presence.value.get(playlist._id) ?? {}
            return {
              id: playlist._id,
              name: playlist.playlistName,
              thumbnail: pickerThumbnail(playlist),
              count: formatNumber(playlist.videos.length),
              detail: presenceText(total, taken, present, allowDuplicates.value, playlist, videos.value),
              selected: chosen.has(playlist._id),
              disabled: isDisabled(playlist._id),
            }
          }),
          newPlaylist: input.defaults ?? null,
        }
      },
      /** @param {{ query?: string, matchVideos?: boolean, allowDuplicates?: boolean, sort?: string }} change */
      set(change) {
        if (change.query !== undefined) query.value = change.query
        if (change.matchVideos !== undefined) matchVideos.value = change.matchVideos
        if (change.allowDuplicates !== undefined) allowDuplicates.value = change.allowDuplicates
        if (change.sort !== undefined) sortBy.value = change.sort
      },
      toggle(/** @type {string} */ id) {
        if (!isDisabled(id)) selected.value = selected.value.includes(id) ? selected.value.filter(other => other !== id) : [...selected.value, id]
      },
      /** Saves, also after the prompt closed while its videos still loaded. */
      async save() {
        const ids = selection()
        if (ids.length === 0) {
          showToast({ message: t('User Playlists.AddVideoPrompt.Toast["You haven\'t selected any playlist yet."]'), icon: ERROR_TOAST_ICON })
          return false
        }
        if (pending && loading.value) {
          handedOver = true
          // Closing the prompt cancels only what it still waits for.
          if (input.prompt) store.commit('setToBeAddedToPlaylistPendingVideos', null)
          const duplicates = allowDuplicates.value
          const scope = getDataScope()
          pending.promise.then(loaded => {
            if (!loaded) return
            // A profile switch meanwhile shows other playlists, which can have the same IDs.
            if (getDataScope() === scope) addVideosToPlaylists(ids, loaded, duplicates)
            else playlistFailed()
          })
          return true
        }
        await addVideosToPlaylists(ids, videos.value, allowDuplicates.value)
        return true
      },
      close() { if (!handedOver) pending?.cancel() },
    }
  },
})

/**
 * @param {number} total
 * @param {number} taken
 * @param {number} present
 * @param {boolean} allowDuplicates
 * @param {any} playlist
 * @param {any[]} videos
 */
function presenceText(total, taken, present, allowDuplicates, playlist, videos) {
  if (total === 0) return undefined
  if (taken === 0) return t('User Playlists.YouTube Playlists Only Take YouTube Videos')
  if (total === 1) {
    const count = toRaw(playlist.videos).filter((/** @type {any} */ video) => video.videoId === videos[0].videoId).length
    return count > 0 ? t('User Playlists.AddVideoPrompt.Added {count} Times', { count }, count) : undefined
  }
  if (present === 0 && taken === total) return undefined
  return allowDuplicates || present === 0
    ? t('User Playlists.AddVideoPrompt.{videoCount}/{totalVideoCount} Videos Already Added', { videoCount: present, totalVideoCount: total })
    : t('User Playlists.AddVideoPrompt.{videoCount}/{totalVideoCount} Videos Will Be Added', { videoCount: taken - present, totalVideoCount: total })
}

const overview = definePage({ name: 'playlists', identity: () => '', create: createOverview })
const playlistPages = definePage({ name: 'playlist', identity: (/** @type {any} */ { id, own }) => [id, own === true], create: createPlaylistPage })

export const playlistSlices = {
  'playlists.overview': overview.slice,
  'playlists.page': playlistPages.slice,
  'playlists.save': savePage.slice,
  'playlists.add': addPage.slice,
  /** Every playlist of the user, for pickers. */
  'playlists.names': () => store.getters.getAllPlaylists.map((/** @type {any} */ playlist) => ({ id: playlist._id, name: playlist.playlistName, videoCount: playlist.videos.length }))
    .sort((/** @type {{ name: string }} */ a, /** @type {{ name: string }} */ b) => collator.value.compare(a.name, b.name)),
}

/** @param {{ page: string }} input */
export const pageOf = input => playlistPages.get(input)

/** What the playlist starts with that shared code asks the user to name. The store has it while its prompt shows. */
function promptedPlaylist() {
  const { description = '', videos = [], sourcePlaylistId } = store.getters.getNewPlaylistVideoObject
  return { description, videos, sourcePlaylistId }
}

export const playlistsApi = {
  /** @param {{ page: string, query?: string, matchVideos?: boolean }} input */
  'playlists.search': input => overview.get(input).search(input),
  /** @param {{ value: string }} input */
  'playlists.sortBy': ({ value }) => store.dispatch('updateUserPlaylistsSortBy', value),
  /** Moves a playlist to a place among those shown, in the custom order. @param {{ id: string, index: number }} input */
  'playlists.move': ({ id, index }) => movePlaylist(id, index),
  /** Starts a refresh of the saved playlists of YouTube, or cancels it. */
  'playlists.refreshSaved': async () => {
    if (playlistBookmarkRefreshState.running) {
      cancelPlaylistBookmarkRefresh()
      return
    }
    const result = await refreshPlaylistBookmarks()
    if (result && result.failed > 0) showToast({ message: t('User Playlists.Saved Playlists Refresh Failed'), icon: ERROR_TOAST_ICON })
  },
  /** @param {{ id: string }} input */
  'playlists.delete': ({ id }) => deletePlaylist(id),
  /** @param {{ id: string }} input */
  'playlists.removeDuplicates': ({ id }) => removeDuplicates(id),
  /** @param {{ id: string }} input */
  'playlists.removeWatched': ({ id }) => removeWatchedVideos(store.getters.getPlaylist(id)),
  /**
   * What the creation prompt offers.
   * @param {{ videos?: any[], sourcePlaylistId?: string, prompt?: boolean }} input `prompt` is for the videos that shared code asked to put in a new playlist
   */
  'playlists.createOptions': ({ videos = [], sourcePlaylistId, prompt = false }) => {
    const available = canCreateYouTubePlaylists()
    const prompted = prompt ? promptedPlaylist() : null
    const refused = available && (prompted?.videos ?? videos).some(video => !playlistTakesVideo({ youTube: {} }, video.videoId))
    return { youTube: available, youTubeRefusesVideos: refused, copiesSource: Boolean(prompted?.sourcePlaylistId ?? sourcePlaylistId) }
  },
  /** @param {{ name: string, exceptId?: string, onYouTube?: boolean }} input */
  'playlists.checkName': ({ name, ...options }) => playlistNameError(name, options),
  /** @param {{ name: string, description?: string, videos?: any[], sourcePlaylistId?: string, addNewSourceVideos?: boolean, onYouTube?: boolean, prompt?: boolean }} input see `playlists.createOptions` */
  'playlists.create': ({ prompt = false, ...input }) => createPlaylist(prompt ? { ...input, ...promptedPlaylist() } : input),
  /** @param {{ playlistIds: string[] }} input what a repair of the playlists would do */
  'playlists.repairPreview': ({ playlistIds }) => {
    const ids = new Set()
    for (const id of playlistIds) {
      for (const video of store.getters.getPlaylist(id)?.videos ?? []) if (needsPlaylistRepair(video)) ids.add(video.videoId)
      if (ids.size > REPAIR_COOKIE_HINT_COUNT) break
    }
    return { ...repairOptions(), suggestsCookies: ids.size > REPAIR_COOKIE_HINT_COUNT }
  },

  /** @param {{ page: string, query: string }} input */
  'playlist.search': input => pageOf(input).setQuery(input.query),
  /** @param {{ page: string, value: string }} input */
  'playlist.sort': input => pageOf(input).setSort(input.value),
  /** @param {{ page: string, value: string }} input */
  'playlist.season': input => pageOf(input).setSeason(input.value),
  /** @param {{ page: string }} input */
  'playlist.retry': input => pageOf(input).retry(),
  /** @param {{ page: string }} input */
  'playlist.closeNotice': input => pageOf(input).closeNotice(),
  /** Moves a video to where it was dropped. @param {{ page: string, itemId: string, order: string[] }} input `order` holds the shown videos' new order */
  'playlist.move': input => pageOf(input).moveTo(input.itemId, input.order),
  /** The user leaves the page, which saves removals. @param {{ page: string }} input */
  'playlist.leave': async input => { await pageOf(input).leave() },
  /** The page's actions and its More menu. @param {{ page: string }} input */
  'playlist.menu': input => registerMenu(pageOf(input).menu()),
  /** @param {{ page: string }} input */
  'playlist.cancelScan': input => pageOf(input).cancelScan(),
  /** @param {{ page: string }} input */
  'playlist.editable': input => pageOf(input).editable(),
  /** @param {{ page: string, name?: string, description?: string }} input */
  'playlist.checkEdit': input => pageOf(input).editErrors(input),
  /** Saves the changed fields of the playlist. @param {{ page: string, changed: any }} input */
  'playlist.edit': input => pageOf(input).edit(input.changed),
  /** @param {{ page: string, format: 'database' | 'youtube' | 'urls' }} input */
  'playlist.export': input => pageOf(input).exportAs(input.format),
  /** @param {{ page: string, neverAskAgain?: boolean }} input */
  'playlist.preload': input => {
    if (input.neverAskAgain) store.dispatch('updateConfirmLargePlaylistPreload', false)
    pageOf(input).startPreload()
  },
  /** Hands the loaded list to the watch page of the tab. @param {{ page: string, tab: string }} input */
  'playlist.openVideo': input => pageOf(input).cacheForWatch(input.tab),

  /** @param {{ page: string, query: string }} input */
  'playlists.save.search': input => savePage.get(input).search(input.query),
  /** Adds the sheet's video to the playlist, or removes it. @param {{ page: string, id: string }} input */
  'playlists.save.toggle': input => savePage.get(input).toggle(input.id),
  /** @param {{ page: string, query?: string, matchVideos?: boolean, allowDuplicates?: boolean, sort?: string }} input */
  'playlists.add.set': input => addPage.get(input).set(input),
  /** @param {{ page: string, id: string }} input */
  'playlists.add.toggle': input => addPage.get(input).toggle(input.id),
  /** @param {{ page: string }} input */
  'playlists.add.save': input => addPage.get(input).save(),
  /** @param {{ page: string }} input */
  'playlists.add.cancel': input => addPage.get(input).close(),
}

/**
 * Groups of playlists and of subscribed channels, which work alike.
 * @param {'playlist' | 'subscription'} kind
 */
function groupStore(kind) {
  return kind === 'playlist'
    ? { list: 'getPlaylistGroupList', select: 'selectPlaylistGroup', create: 'createPlaylistGroup', save: 'savePlaylistGroup', delete: 'deletePlaylistGroup', members: 'playlistIds' }
    : { list: 'getSubscriptionGroupList', select: 'selectSubscriptionGroup', create: 'createSubscriptionGroup', save: 'saveSubscriptionGroup', delete: 'deleteSubscriptionGroup', members: 'channelIds' }
}

/** @typedef {'playlist' | 'subscription'} GroupKind */

export const groupsApi = {
  /** Without an ID, everything shows. @param {{ kind: GroupKind, id?: string | null }} input */
  'groups.select': ({ kind, id = null }) => store.dispatch(groupStore(kind).select, id),
  /** What the editor of a group starts with, or of a new one. @param {{ kind: GroupKind, id?: string, memberIds?: string[] }} input */
  'groups.edit': ({ kind, id, memberIds = [] }) => {
    const names = groupStore(kind)
    const group = id ? store.getters[names.list].find((/** @type {any} */ entry) => entry.id === id) : null
    const members = new Set(group ? group[names.members] : memberIds)
    const items = kind === 'playlist'
      ? allPlaylists.value.map(playlist => ({ id: playlistGroupKey(playlist), name: playlistDetails(playlist).title, thumbnail: pickerThumbnail(playlist) }))
      : getGroupChannels(t).map(({ thumbnail, fallbackIcon, platformIcon, ...channel }) => ({
          ...channel,
          thumbnail: channel.platformName ? thumbnail : channelThumbnail(thumbnail),
          placeholderIcon: iconName(fallbackIcon),
          platformIcon: iconName(platformIcon),
        }))
    // Members lead the list, in an order that stays while the editor is open.
    const sorted = items.toSorted((/** @type {any} */ a, /** @type {any} */ b) => Number(members.has(b.id)) - Number(members.has(a.id)) || collator.value.compare(a.name, b.name))
    return {
      id: group?.id ?? null,
      name: group?.name ?? '',
      // As saved and as in `icons`, not as drawn, since saving sends it back.
      icon: typeof group?.icon === 'string' ? group.icon : iconName(group?.icon) ?? null,
      showInAll: group ? group.showInAll !== false : true,
      icons: GROUP_ICONS,
      iconLabels: getTabGroupIconLabels(t),
      items: sorted.map((/** @type {any} */ item) => ({ ...item, included: members.has(item.id) })),
    }
  },
  /**
   * Saves an edited group, or creates one.
   * @param {{ kind: GroupKind, id?: string, name: string, icon?: string | null, showInAll?: boolean, addedIds?: string[], removedIds?: string[], select?: boolean }} input
   *   `select` shows a created group in the list of the playlists or channels
   * @returns {Promise<string | null>} the group's ID, null when it was not saved
   */
  'groups.save': async ({ kind, id, name, icon, showInAll, addedIds = [], removedIds = [], select = false }) => {
    const names = groupStore(kind)
    const groupIcon = icon?.startsWith('emoji:') ? { type: 'emoji', value: icon.slice('emoji:'.length) } : icon ?? undefined
    const fields = {
      name: name.trim(),
      ...(groupIcon ? { icon: groupIcon } : {}),
      ...(kind === 'subscription' && showInAll === false ? { showInAll: false } : {}),
    }
    if (fields.name === '') return null
    if (id) {
      // Another device can delete the group while it is edited, which then comes back with its members.
      const saved = store.getters[names.list].find((/** @type {any} */ group) => group.id === id)?.[names.members] ?? []
      const members = [...new Set([...saved.filter((/** @type {string} */ member) => !removedIds.includes(member)), ...addedIds])]
      if (await store.dispatch(names.save, { group: { ...fields, id, [names.members]: members }, addedIds: [...addedIds], removedIds: [...removedIds] })) return id
    } else {
      const created = await store.dispatch(names.create, { ...fields, [names.members]: [...addedIds] })
      if (created) {
        if (select) await store.dispatch(names.select, created)
        return created
      }
    }
    showToast({ message: t('Subscription Groups.Save Failed'), icon: ERROR_TOAST_ICON })
    return null
  },
  /** @param {{ kind: GroupKind, id: string }} input */
  'groups.delete': async ({ kind, id }) => {
    const deleted = await store.dispatch(groupStore(kind).delete, id)
    if (deleted === false) showToast({ message: t('Subscription Groups.Delete Failed'), icon: ERROR_TOAST_ICON })
    return deleted !== false
  },
  /** @param {{ kind: GroupKind, id: string, memberIds: string[], included: boolean }} input */
  'groups.setMembers': async ({ kind, id, memberIds, included }) => {
    if (kind === 'playlist') {
      for (const memberId of memberIds) await setPlaylistInGroup(id, memberId, included)
      return
    }
    if (await store.dispatch('setChannelsInSubscriptionGroup', { groupId: id, memberIds: [...memberIds], included }) === false) {
      showToast({ message: t('Subscription Groups.Save Failed'), icon: ERROR_TOAST_ICON })
    }
  },
}
