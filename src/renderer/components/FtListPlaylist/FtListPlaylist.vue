<template>
  <div
    ref="card"
    class="ft-list-video ft-list-item"
    :class="{
      [appearance]: true,
      list: listType === 'list',
      grid: listType !== 'list'
    }"
    @contextmenu="openPlaylistContextMenu"
    @keydown="handleContextMenuKeydown"
    @pointerdown="startMenuHold"
    @pointermove="moveMenuHold"
    @pointerup="cancelMenuHold"
    @pointercancel="cancelMenuHold"
    @dragstart="handleMenuHoldDragStart"
  >
    <div
      v-if="showGrabBar"
      class="grabBar"
      role="button"
      tabindex="0"
      :aria-label="t('User Playlists.Reorder Hint')"
      :title="t('User Playlists.Reorder Hint')"
      aria-keyshortcuts="ArrowUp ArrowDown Home End"
    >
      <FtIcon :icon="['fas', 'bars']" />
    </div>
    <div
      class="videoThumbnail"
    >
      <RouterLink
        class="thumbnailLink"
        :to="playlistPageLinkTo"
        :data-tab-title="titleForDisplay"
        tabindex="-1"
        aria-hidden="true"
      >
        <FtRetryImage
          alt=""
          :src="thumbnailForDisplay"
          class="thumbnailImage"
          :class="{ blur: blurThumbnails }"
        />
      </RouterLink>
      <div
        class="videoCountContainer"
        :class="{ hasCountText: playlistMetadata.itemCountText }"
      >
        <div class="background" />
        <div class="inner">
          <!-- eslint-disable-next-line @intlify/vue-i18n/no-raw-text -- Infinity is a language-independent count indicator. -->
          <div>{{ playlistMetadata.itemCountText ?? (playlistMetadata.videoCount < 0 ? '∞' : playlistMetadata.videoCount) }}</div>
          <div><FtIcon :icon="['fas', playlistTypeIcon]" /></div>
        </div>
      </div>
    </div>
    <div class="info">
      <RouterLink
        class="title"
        :to="playlistPageLinkTo"
        :data-tab-title="titleForDisplay"
        :title="store.getters.getTitleLineLimit > 0 ? playlistMetadata.title : null"
      >
        <h3
          class="h3Title"
          dir="auto"
        >
          <!-- No whitespace before the title, so its text content stays unchanged. -->
          <FtIcon
            v-if="isPinnedToTop"
            class="pinnedIcon"
            :icon="['fas', 'arrow-up-to-line']"
            role="img"
            :aria-label="t('User Playlists.Pinned to Top')"
            :title="t('User Playlists.Pinned to Top')"
          /><FtIcon
            v-if="data.youTube"
            class="youTubeIcon"
            :icon="['fab', 'youtube']"
            role="img"
            :aria-label="t('User Playlists.Synced with YouTube')"
            :title="t('User Playlists.Synced with YouTube')"
          />{{ titleForDisplay }}
        </h3>
      </RouterLink>
      <div
        v-if="!isUserPlaylist"
        class="infoLine"
      >
        <RouterLink
          v-if="playlistMetadata.channelId && enableChannelLinks"
          class="channelName"
          dir="auto"
          :to="`/channel/${playlistMetadata.channelId}`"
          :data-tab-title="playlistMetadata.channelName"
        >
          <FtChannelAvatar
            v-if="showChannelAvatar"
            :thumbnail="channelThumbnail"
          />
          <span class="channelNameText"><FtVerifiedBadge
            :name="playlistMetadata.channelName"
            :verified="data.authorVerified"
            :artist="data.authorVerifiedArtist"
            :subscribed="channelSubscribed"
          /></span>
          <FtIcon
            v-if="showPlatformBadge"
            class="platformIcon"
            :icon="['fab', 'youtube']"
            role="img"
            aria-label="YouTube"
            title="YouTube"
          />
        </RouterLink>
        <bdi
          v-else
          class="channelName"
        >
          <FtChannelAvatar
            v-if="showChannelAvatar"
            :thumbnail="channelThumbnail"
          />
          <span class="channelNameText"><FtVerifiedBadge
            :name="playlistMetadata.channelName"
            :verified="data.authorVerified"
            :artist="data.authorVerifiedArtist"
            :subscribed="channelSubscribed"
          /></span>
          <FtIcon
            v-if="showPlatformBadge"
            class="platformIcon"
            :icon="['fab', 'youtube']"
            role="img"
            aria-label="YouTube"
            title="YouTube"
          />
        </bdi>
      </div>
      <div class="buttonStack playlistButtonStack">
        <FtIconButton
          v-if="store.getters.getShowVideoMenuButton"
          ref="menuButton"
          class="optionsButton"
          :title="t('Video.More Options')"
          :icon="['fas', 'ellipsis-vertical']"
          theme="base-no-default"
          :size="16"
          :aria-expanded="false"
          @click="openPlaylistOptionsMenu"
        />
      </div>
    </div>
    <WatchVideoDownloadPrompt
      v-if="enableDownloads && showDownloadPrompt"
      :playlist-id="isUserPlaylist ? '' : playlistMetadata.playlistId"
      :playlist-key="playlistMetadata.playlistId"
      :video-ids="isUserPlaylist ? downloadableVideos.map(video => video.videoId) : []"
      :is-playlist="true"
      :video-count="downloadVideoCount"
      :title="playlistMetadata.title"
      :thumbnail="downloadThumbnail"
      :videos="isUserPlaylist ? downloadableVideos : downloadVideos"
      :more-videos-available="!isUserPlaylist && moreDownloadVideosAvailable"
      :videos-loading="!isUserPlaylist && downloadVideosLoading"
      @select-videos="loadRemainingDownloadVideos"
      @close="showDownloadPrompt = false"
    />
  </div>
</template>

<script setup>
import { useContextMenuHold } from '../../composables/useContextMenuHold'
import { lightHaptic } from '../../helpers/mobileHaptics'
import FtRetryImage from '../FtRetryImage.vue'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'
import { FtIcon } from '@opentubex/icons'
import { computed, inject, onBeforeUnmount, ref, toRaw, toRef, useTemplateRef, watch } from 'vue'
import WatchVideoDownloadPrompt from '../WatchVideoDownloadPrompt/lazyWatchVideoDownloadPrompt'
import { downloadMenuItem } from '../../helpers/templateDownloads'
import { useI18n } from 'vue-i18n'

import FtChannelAvatar from '../FtChannelAvatar/FtChannelAvatar.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtVerifiedBadge from '../FtVerifiedBadge/FtVerifiedBadge.vue'
import { platformBadgesKey, subscribedBadgesKey } from '../../helpers/subscribedBadges'

import store from '../../store/index'
import { useListType } from '../../composables/useListType'
import { getDataScope } from '../../../datastores/handlers/index'

import { useResultChannelAvatar } from '../../composables/useResultChannelAvatar'
import { usePlaylistDownloadVideos } from '../../composables/usePlaylistDownloadVideos'
import { copyToClipboard, getSavedVideoThumbnailUrl, openInExternalPlayer, openInternalPath, showToast } from '../../helpers/utils'
import { isExternalMediaHistoryId } from '../../helpers/externalMediaHistory'
import { openButtonMenu } from '../../helpers/buttonMenu'
import { getGroupIconProp } from '../../helpers/groups'
import { playlistGroupKey } from '../../helpers/playlist-groups'
import { keepsBrowserContextMenu } from '../../helpers/browserContextMenu'
import thumbnailPlaceholder from '../../assets/img/thumbnail_placeholder.svg'

const props = defineProps({
  data: {
    type: Object,
    required: true
  },
  appearance: {
    type: String,
    required: true
  },
  searchQueryText: {
    type: String,
    default: ''
  },
  showGrabBar: {
    type: Boolean,
    default: false
  },
})

const { t, locale } = useI18n()
const menuButton = useTemplateRef('menuButton')
const card = useTemplateRef('card')
const openMobileContextActions = inject('openMobileContextActions')
// Only the Playlists page sorts pinned playlists first.
const canPinPlaylistsToTop = inject('canPinPlaylistsToTop', false)
const isPinnedToTop = computed(() => canPinPlaylistsToTop && store.getters.getUserPlaylistsPinnedIds.includes(playlistMetadata.value.playlistId))
function togglePinnedToTop() {
  const id = playlistMetadata.value.playlistId
  const pin = !isPinnedToTop.value
  store.dispatch('updateUserPlaylistsPinnedIds', pinnedIds => [...pinnedIds.filter(pinnedId => pinnedId !== id), ...pin ? [id] : []])
}
// User playlists and saved ones can show in the navigation.
const canPinToNavigation = computed(() => isUserPlaylist.value || isPlaylistBookmark.value)
const isPinnedToNavigation = computed(() => canPinToNavigation.value && store.getters.getPinnedPlaylistIds.includes(playlistMetadata.value.playlistId))
function togglePinnedToNavigation() {
  const id = playlistMetadata.value.playlistId
  const pin = !isPinnedToNavigation.value
  store.dispatch('updatePinnedPlaylistIds', pinnedIds => [...pinnedIds.filter(pinnedId => pinnedId !== id), ...pin ? [id] : []])
}
// The Playlists page lets its cards add playlists to groups, and opens its group editor for new ones.
const openPlaylistGroupEditor = inject('openPlaylistGroupEditor', null)
function playlistGroupMenuItem() {
  const id = playlistGroupKey(props.data)
  /** @type {import('../../helpers/playlist-groups').PlaylistGroup[]} */
  const groups = store.getters.getPlaylistGroupList
  return {
    label: t('Subscription Groups.Groups'),
    icon: ['fas', 'folder-open'],
    submenu: [
      ...groups.map(group => {
        const included = group.playlistIds.includes(id)
        return {
          type: 'checkbox',
          label: group.name,
          icon: getGroupIconProp(group.icon) ?? ['fas', 'folder-open'],
          checked: included,
          enabled: true,
          run: () => setPlaylistInGroup(group.id, id, !included),
        }
      }),
      ...groups.length > 0 ? [{ type: 'separator' }] : [],
      { label: t('Subscription Groups.New Group'), icon: ['fas', 'plus'], enabled: true, run: () => openPlaylistGroupEditor([id]) },
    ],
  }
}
async function setPlaylistInGroup(groupId, playlistId, included) {
  if (!await store.dispatch('setPlaylistInPlaylistGroup', { groupId, playlistId, included })) {
    showToast({ message: t('Subscription Groups.Save Failed'), icon: ['fas', 'circle-exclamation'] })
  }
}
const playlistMenuItems = computed(() => {
  const items = store.getters.getTabsEnabled
    ? [{
        label: t('Context Menu.Open in a New Tab'),
        shortLabel: t('New Tab'),
        icon: ['fas', 'arrow-up-right-from-square'],
        quickAction: true,
        run: () => openInternalPath({ ...playlistPageLinkTo.value, title: titleForDisplay.value, doCreateNewTab: true, makeActive: !store.getters.getOpenNewTabsInBackground, morphFrom: card.value })
      }]
    : []
  if (process.env.IS_ELECTRON) {
    items.push({
      label: t('Context Menu.Open in a New Window'),
      shortLabel: t('New Window'),
      icon: ['fas', 'up-right-from-square'],
      quickAction: true,
      run: () => openInternalPath({ ...playlistPageLinkTo.value, title: titleForDisplay.value, doCreateNewWindow: true, makeActive: true })
    })
  }
  if (store.getters.getIncognitoTabsEnabled) {
    items.push({
      label: t('Context Menu.Open in an Incognito Tab'),
      icon: ['fas', 'user-secret'],
      run: () => openInternalPath({ ...playlistPageLinkTo.value, title: titleForDisplay.value, doCreateNewTab: true, incognito: true, morphFrom: card.value })
    })
  }
  if (items.length > 0) items.push({ type: 'separator' })
  if (externalPlayer.value !== '' && !isUserPlaylist.value) {
    items.push({
      label: t('Video.External Player.OpenInTemplate', { externalPlayer: externalPlayer.value }),
      icon: ['fas', 'external-player'],
      run: handleExternalPlayer,
    })
  }
  if (supportsYtDlp && enableDownloads.value && downloadVideoCount.value > 0) {
    items.push(downloadMenuItem({
      label: t('Downloads.Download Playlist'),
      target: () => ({
        playlistId: isUserPlaylist.value ? '' : playlistMetadata.value.playlistId,
        playlistKey: playlistMetadata.value.playlistId,
        videoIds: isUserPlaylist.value ? downloadableVideos.value.map(video => video.videoId) : [],
        isPlaylist: true,
        videoCount: downloadVideoCount.value,
        title: playlistMetadata.value.title,
        thumbnail: downloadThumbnail.value
      }),
      customize: () => { showDownloadPrompt.value = true },
      t,
      locale
    }))
  }
  if (canPinToNavigation.value) {
    items.push({
      label: isPinnedToNavigation.value ? t('User Playlists.Unpin from Navigation') : t('User Playlists.Pin to Navigation'),
      icon: ['fas', isPinnedToNavigation.value ? 'thumbtack-slash' : 'thumbtack'],
      run: togglePinnedToNavigation,
    })
  }
  if (canPinPlaylistsToTop) {
    items.push({
      label: isPinnedToTop.value ? t('User Playlists.Unpin from Top of Playlists') : t('User Playlists.Pin to Top of Playlists'),
      icon: ['fas', 'arrow-up-to-line'],
      run: togglePinnedToTop,
    })
  }
  if (openPlaylistGroupEditor !== null) items.push(playlistGroupMenuItem())
  if (isUserPlaylist.value) {
    items.push({
      label: markedAsQuickBookmarkTarget.value ? t('User Playlists.Quick Bookmark Enabled') : t('User Playlists.Enable Quick Bookmark With This Playlist'),
      icon: markedAsQuickBookmarkTarget.value ? quickBookmarkIcon.value : ['far', 'bookmark'],
      enabled: !markedAsQuickBookmarkTarget.value,
      run: enableQuickBookmarkForThisPlaylist,
    })
  }
  if (isPlaylistBookmark.value) {
    items.push({
      label: t('User Playlists.Remove Saved Playlist'), icon: ['fas', 'bookmark'], run: removePlaylistBookmark,
    })
  }
  // Playlists here link to YouTube when synced from or copied from a playlist there.
  const youTubePlaylistId = isUserPlaylist.value
    ? props.data.youTube?.playlistId ?? props.data.sourcePlaylistId
    : playlistMetadata.value.playlistId
  if (youTubePlaylistId) {
    items.push({
      label: t('Context Menu.Copy YouTube Link'),
      icon: ['fab', 'youtube'],
      run: () => copyToClipboard(`https://www.youtube.com/playlist?list=${encodeURIComponent(youTubePlaylistId)}`)
    })
  }
  return items.map(item => ({ enabled: true, ...item }))
})

const { startMenuHold, moveMenuHold, cancelMenuHold, handleMenuHoldDragStart, suppressMenuHoldClick } = useContextMenuHold(openPlaylistContextMenu)

function openPlaylistOptionsMenu() {
  cancelMenuHold()
  openButtonMenu(menuButton.value.$el.querySelector('button'), playlistMenuItems, titleForDisplay.value)
}
function openPlaylistContextMenu(event) {
  if (event.target.closest('a.channelName, [role="dialog"], [role="menu"], .iconDropdown')) return
  if (event.pointerType !== 'touch' && keepsBrowserContextMenu(event)) return
  event.preventDefault()
  event.stopPropagation()
  cancelMenuHold()
  if (event.pointerType === 'touch') {
    suppressMenuHoldClick()
    openMobileContextActions({ title: titleForDisplay.value, actions: playlistMenuItems, source: event.target })
    lightHaptic()
    return
  }
  const bounds = event.target.getBoundingClientRect()
  const keyboard = event.type === 'keydown' || (event.clientX === 0 && event.clientY === 0)
  window.dispatchEvent(new CustomEvent('opentubex:context-menu', {
    detail: { x: keyboard ? bounds.left : event.clientX, y: keyboard ? bounds.bottom : event.clientY, items: playlistMenuItems, contextEvent: event }
  }))
}
function handleContextMenuKeydown(event) {
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) openPlaylistContextMenu(event)
}
onBeforeUnmount(() => {
  window.dispatchEvent(new CustomEvent('opentubex:close-context-menu', { detail: playlistMenuItems }))
})

const showDownloadPrompt = ref(false)
const enableDownloads = computed(() => store.getters.getEnableDownloads)

watch(enableDownloads, (enabled) => {
  if (!enabled) showDownloadPrompt.value = false
})

// The prompt's video selection lists a YouTube playlist's videos, which this item doesn't have
const {
  videos: downloadVideos,
  moreVideosAvailable: moreDownloadVideosAvailable,
  videosLoading: downloadVideosLoading,
  loadFirstPage: loadFirstDownloadVideosPage,
  loadRemainingPages: loadRemainingDownloadVideos,
  reset: resetDownloadVideos
} = usePlaylistDownloadVideos()
watch(showDownloadPrompt, (shown) => {
  if (shown && !isUserPlaylist.value) loadFirstDownloadVideosPage(playlistMetadata.value.playlistId)
  else resetDownloadVideos()
})

const listType = useListType()

/** @type {import('vue').ComputedRef<boolean>} */
const blurThumbnails = computed(() => store.getters.getBlurThumbnails)

/** @type {import('vue').ComputedRef<'' | 'start' | 'middle' | 'end' | 'hidden' | 'blur'>} */
const thumbnailPreference = computed(() => store.getters.getThumbnailPreference)

/** @type {import('vue').ComputedRef<'local' | 'invidious'>} */
const backendPreference = computed(() => store.getters.getBackendPreference)

/** @type {import('vue').ComputedRef<string>} */
const currentInvidiousInstanceUrl = computed(() => store.getters.getCurrentInvidiousInstanceUrl)

const isUserPlaylist = computed(() => props.data._id != null)
// Playlist downloads take YouTube videos. Media from other sites downloads from its own menu.
const downloadableVideos = computed(() => isUserPlaylist.value ? toRaw(props.data.videos).filter(video => !isExternalMediaHistoryId(video.videoId)) : [])
const downloadVideoCount = computed(() => isUserPlaylist.value ? downloadableVideos.value.length : playlistMetadata.value.videoCount)
const isPlaylistBookmark = computed(() => props.data.isPlaylistBookmark === true)
const playlistTypeIcon = computed(() => {
  if (!isUserPlaylist.value) {
    if (props.data.isPodcast === true) return 'podcast'
    if (props.data.isAlbum === true) return 'music'
    if (props.data.isCourse === true) return 'graduation-cap'
    if (props.data.isShow === true) return 'tv'
  }
  return 'list'
})
const playlistMetadata = computed(() => {
  if (isUserPlaylist.value) {
    let thumbnailUrl = thumbnailPlaceholder
    if (props.data.videos.length > 0) {
      // Media from other sites keeps the thumbnail saved with it.
      thumbnailUrl = getSavedVideoThumbnailUrl(props.data.videos[0], backendPreference.value, currentInvidiousInstanceUrl.value) ?? thumbnailPlaceholder
    }

    return {
      playlistId: props.data._id,
      title: props.data.playlistName,
      thumbnailUrl: props.data.customThumbnail || thumbnailUrl,
      defaultThumbnailUrl: thumbnailUrl,
      channelName: '',
      channelId: '',
      videoCount: props.data.videos.length,
    }
  }

  if (props.data.dataSource === 'local') {
    return {
      playlistId: props.data.playlistId,
      title: props.data.title,
      thumbnailUrl: props.data.thumbnail,
      channelName: props.data.channelName,
      channelId: props.data.channelId,
      videoCount: props.data.videoCount,
      itemCountText: props.data.itemCountText,
    }
  }

  let thumbnailUrl = thumbnailPlaceholder
  if (props.data.proxyThumbnail === false) {
    thumbnailUrl = props.data.playlistThumbnail
  } else if (typeof props.data.playlistThumbnail === 'string' && props.data.playlistThumbnail !== '') {
    thumbnailUrl = props.data.playlistThumbnail.replace(/(?:mq|hq|sd)default\.(jpg|webp)(?=[?#]|$)/, 'maxresdefault.$1')
    // Yattee servers don't proxy images
    if (backendPreference.value !== 'yattee' && (!isPlaylistBookmark.value || backendPreference.value === 'invidious')) {
      thumbnailUrl = thumbnailUrl.replace('https://i.ytimg.com', currentInvidiousInstanceUrl.value)
    }
  }

  return {
    playlistId: props.data.playlistId,
    title: props.data.title,
    thumbnailUrl,
    channelName: props.data.author,
    channelId: props.data.authorId,
    videoCount: props.data.videoCount,
  }
})

const showSubscribedBadge = inject(subscribedBadgesKey, false)
const showPlatformBadge = inject(platformBadgesKey, false)
const channelSubscribed = computed(() => showSubscribedBadge && !!playlistMetadata.value.channelId &&
  store.getters.getActiveSubscribedChannelIdSet.has(playlistMetadata.value.channelId))

const titleForDisplay = computed(() => {
  const { title } = playlistMetadata.value
  if (typeof title !== 'string') return ''
  if (title.length <= 255) return title
  return `${title.slice(0, 255)}...`
})

/** @type {import('vue').ComputedRef<string>} */
const thumbnailForDisplay = computed(() => {
  return thumbnailPreference.value !== 'hidden'
    ? playlistMetadata.value.thumbnailUrl
    : thumbnailPlaceholder
})

const downloadThumbnail = computed(() => isUserPlaylist.value && thumbnailPreference.value !== 'hidden'
  ? playlistMetadata.value.defaultThumbnailUrl
  : thumbnailForDisplay.value)

// For `router-link` attribute `to`
const playlistPageLinkTo = computed(() => {
  const query = {
    playlistType: isUserPlaylist.value ? 'user' : '',
    searchQueryText: props.searchQueryText,
  }
  const playlistThumbnail = props.data.dataSource === 'local'
    ? props.data.thumbnail
    : props.data.playlistThumbnail
  if (!isUserPlaylist.value && typeof playlistThumbnail === 'string' && playlistThumbnail !== '') {
    query.playlistThumbnail = playlistThumbnail
  }
  // The playlist page lists a show's seasons
  if (!isUserPlaylist.value && props.data.isShow === true) {
    query.show = '1'
  }

  return {
    path: `/playlist/${playlistMetadata.value.playlistId}`,
    query,
  }
})

const channelId = computed(() => playlistMetadata.value.channelId)

const showChannelAvatar = computed(() => (
  !store.getters.getHideChannelAvatars &&
  (props.appearance === 'result' || props.appearance === 'youtubeShort') &&
  typeof playlistMetadata.value.channelName === 'string' &&
  playlistMetadata.value.channelName !== '' &&
  typeof playlistMetadata.value.channelId === 'string' &&
  playlistMetadata.value.channelId !== ''
))

const { channelThumbnail } = useResultChannelAvatar(
  toRef(props, 'data'),
  channelId,
  showChannelAvatar
)

/** @type {import('vue').ComputedRef<string | null>} */
const quickBookmarkPlaylistId = computed(() => store.getters.getActiveQuickBookmarkTargetPlaylistId)
const quickBookmarkIcon = computed(() => store.getters.getQuickBookmarkIcon)

const markedAsQuickBookmarkTarget = computed(() => {
  // Only user playlists can be target
  return playlistMetadata.value.playlistId != null &&
    quickBookmarkPlaylistId.value != null &&
    quickBookmarkPlaylistId.value === playlistMetadata.value.playlistId
})

async function enableQuickBookmarkForThisPlaylist() {
  const currentQuickBookmarkTargetPlaylist = store.getters.getQuickBookmarkPlaylist

  // An undo after a profile switch restores this profile's target.
  const scope = getDataScope()
  store.dispatch('updateActiveQuickBookmarkTarget', playlistMetadata.value.playlistId)

  if (currentQuickBookmarkTargetPlaylist != null) {
    showToast({
      message: t('User Playlists.SinglePlaylistView.Toast["This playlist is now used for quick bookmark instead of {oldPlaylistName}. Click here to undo"]', {
        oldPlaylistName: currentQuickBookmarkTargetPlaylist.playlistName,
      }),
      time: 5000,
      action: () => {
        store.dispatch('updateActiveQuickBookmarkTarget', { playlistId: currentQuickBookmarkTargetPlaylist._id, scope })
        showToast({
          message: t('User Playlists.SinglePlaylistView.Toast["Reverted to use {oldPlaylistName} for quick bookmark"]', {
            oldPlaylistName: currentQuickBookmarkTargetPlaylist.playlistName,
          }),
          time: 5000,
          icon: ['fas', 'arrow-rotate-left'],
        })
      },
      icon: ['fas', 'bookmark'],
    })
  } else {
    showToast({
      message: t('User Playlists.SinglePlaylistView.Toast.This playlist is now used for quick bookmark'),
      icon: ['fas', 'bookmark'],
    })
  }
}

async function removePlaylistBookmark() {
  const removed = await store.dispatch('removePlaylistBookmark', playlistMetadata.value.playlistId)
  if (!removed) {
    showToast({
      message: t('User Playlists.SinglePlaylistView.Toast["There was an issue with updating this playlist."]'),
      icon: ['fas', 'circle-exclamation'],
    })
  }
}

/** @type {import('vue').ComputedRef<string>} */
const externalPlayer = computed(() => store.getters.getExternalPlayer)

/** @type {import('vue').ComputedRef<number>} */
const defaultPlayback = computed(() => store.getters.getDefaultPlayback)

const enableChannelLinks = computed(() => !store.getters.getDisableChannelLinks)

function handleExternalPlayer() {
  if (process.env.IS_ELECTRON) {
    openInExternalPlayer({
      playlistId: playlistMetadata.value.playlistId,
      playbackRate: defaultPlayback.value,
    })
  }
}
</script>

<style scoped lang="scss" src="./FtListPlaylist.scss" />
