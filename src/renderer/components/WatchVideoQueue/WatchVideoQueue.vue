<template>
  <FtCard
    class="watchQueue"
    :class="{ fullscreenQueue: fullscreenOverlay }"
    :style="{ '--sidebar-panel-max-block-size': listSize ? `${listSize + 220}px` : null }"
  >
    <Teleport
      :to="phonePanelHeader || 'body'"
      :disabled="!phonePanelHeader"
    >
      <header
        ref="queueHeader"
        class="queueHeader"
        :class="{ fullscreenDockHeader: fullscreenOverlay }"
      >
        <div class="queueHeading">
          <h3 class="queueTitle">
            <FtIcon
              v-if="fullscreenOverlay || phonePanelHeader"
              class="queueTitleIcon phonePanelTitleIcon"
              :icon="['fas', 'queue']"
              aria-hidden="true"
            />
            <span
              ref="queueLabel"
              class="queueLabel"
            >{{ t('Video.Queue') }}</span>
          </h3>
          <span class="queueCount">
            {{ t('Video.Queue Video Count', { count: items.length }, items.length) }}
          </span>
        </div>
        <button
          v-if="showSaveQueue"
          type="button"
          class="queueHeaderAction saveQueue"
          :aria-label="t('Video.Save Queue to Playlist')"
          :title="t('Video.Save Queue to Playlist')"
          @click="saveToPlaylist"
        >
          <FtIcon
            :icon="['fas', 'playlist-add']"
            aria-hidden="true"
          />
        </button>
        <button
          type="button"
          class="queueHeaderAction clearQueue"
          :aria-label="t('Video.Clear Queue')"
          :title="t('Video.Clear Queue')"
          @click="clearQueue"
        >
          <FtIcon
            class="clearQueueIcon"
            :icon="['fas', 'trash']"
            aria-hidden="true"
          />
          <span class="clearQueueLabel">{{ t('Video.Clear Queue') }}</span>
        </button>
        <button
          v-if="fullscreenOverlay"
          type="button"
          class="fullscreenDockClose"
          :aria-label="t('Close')"
          :title="t('Close')"
          @click="emit('close')"
        >
          <FtIcon :icon="['fas', 'xmark']" />
        </button>
      </header>
    </Teleport>

    <p
      :id="reorderInstructionsId"
      class="queueReorderInstructions"
    >
      {{ t('Video.Reorder Queue Item Instructions') }}
    </p>
    <div
      ref="queueItems"
      v-overlay-scrollbars
      class="queueItems"
      :style="{ '--panel-resize-size': listSize ? `${listSize}px` : null }"
      data-scrollbar-keep-end
      @scroll.passive="updateScrollFade(queueItems)"
    >
      <TransitionGroup
        ref="queueContent"
        name="queueItem"
        tag="ol"
        class="queueItemsContent"
        :data-skip-move="draggedItemId !== null ? '' : null"
      >
        <FtWindowedListItem
          v-for="(item, index) in items"
          :key="item.queueItemId"
          tag="li"
          class="queueItem"
          :initially-visible="index < INITIALLY_VISIBLE_ROWS"
          :keep-mounted="draggedItemId === String(item.queueItemId)"
          :frozen="draggedItemId !== null"
          :data-queue-item-id="String(item.queueItemId)"
          :class="{ dragging: draggedItemId === String(item.queueItemId) }"
          :style="rowStyle(String(item.queueItemId))"
          :aria-posinset="index + 1"
          :aria-setsize="items.length"
        >
          <button
            :ref="element => setQueueDragHandle(item.queueItemId, element)"
            type="button"
            class="queueDragHandle"
            :aria-label="t('Video.Reorder Queue Item', { title: item.title })"
            :aria-describedby="reorderInstructionsId"
            aria-keyshortcuts="ArrowUp ArrowDown"
            :title="t('Video.Drag to Reorder Queue', { title: item.title })"
            @dragstart.prevent
            @pointerdown="startPointerDrag($event, String(item.queueItemId))"
            @pointermove="movePointerDrag"
            @pointerup="endPointerDrag"
            @pointercancel="cancelPointerDrag"
            @lostpointercapture="cancelPointerDrag"
            @keydown.up.prevent="moveWithKeyboard(item.queueItemId, -1)"
            @keydown.down.prevent="moveWithKeyboard(item.queueItemId, 1)"
          >
            <FtIcon :icon="['fas', 'bars']" />
          </button>
          <FtListVideo
            v-if="isYoutubeVideo(item)"
            class="queueVideo"
            :data="queueItemListData(item)"
            appearance="watchPlaylistItem"
            force-list-type="list"
            :row-menu-items="queueItemActions(item.queueItemId)"
            @open-video="({ opensWatchPage }) => playQueuedVideo(item.queueItemId, opensWatchPage)"
            @pause-player="emit('pause-player')"
          />
          <!-- Downloads and media from other sites have no YouTube metadata or actions -->
          <RouterLink
            v-else
            class="queueVideo externalQueueVideo"
            :to="item.route ?? `/watch/${item.videoId}`"
            :data-tab-title="item.title"
            @click.capture="openQueuedMediaInExternalPlayer(item.queueItemId, $event)"
            @auxclick.middle="openQueuedMediaInExternalPlayer(item.queueItemId, $event)"
            @click="playExternalQueuedVideo(item.queueItemId, $event)"
            @contextmenu="openContextMenu"
            @keydown="handleMenuKeydown"
            @pointerdown="startMenuHold"
            @pointermove="moveMenuHold"
            @pointerup="cancelMenuHold"
            @pointercancel="cancelMenuHold"
            @dragstart="handleMenuHoldDragStart"
          >
            <span class="queueThumbnail">
              <FtRetryImage
                class="queueThumbnailImage"
                :src="store.getters.getThumbnailPreference === 'hidden' ? '' : item.thumbnail"
                sizes="134px"
                alt=""
              />
              <span
                v-if="!item.isLive && item.lengthSeconds > 0"
                class="queueDuration"
              >{{ formatDurationAsTimestamp(item.lengthSeconds) }}</span>
              <!-- Like YouTube videos in the queue, media from other sites shows its length and how far it was watched -->
              <FtEmbeddedProgress
                v-if="externalProgress(item) > 0"
                class="queueProgress"
                :progress="externalProgress(item) * 100"
                :corner-radius="8 * store.getters.getUiRoundness / 100"
                :end-arc-fraction="0.5"
                :line-width="3"
                :start-arc-fraction="0.5"
              />
            </span>
            <span class="queueDetails">
              <h3
                class="queueVideoTitle"
                dir="auto"
                :title="store.getters.getTitleLineLimit > 0 ? item.title : null"
              >{{ item.title }}</h3>
              <span
                class="queueAuthor"
                dir="auto"
              >{{ item.author }}</span>
            </span>
          </RouterLink>
          <FtIconButton
            v-if="store.getters.getShowQueueMenuButtons"
            :ref="element => setQueueItemMenuButton(item.queueItemId, element)"
            class="queueItemMenu"
            :title="t('Video.More Options')"
            theme="base-no-default"
            :size="18"
            :padding="queueItemMenuPadding"
            :aria-expanded="false"
            @click="openQueueItemMenu(item.queueItemId)"
          />
        </FtWindowedListItem>
      </TransitionGroup>
    </div>
    <p
      class="queueReorderStatus"
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {{ queueReorderStatus }}
    </p>
    <FtPanelResizeHandle
      v-model="listSize"
      :target="queueItems"
      :disabled="fullscreenOverlay"
    />
  </FtCard>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { inject, computed, nextTick, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useOrderedItemReorder } from '../../composables/useOrderedItemReorder'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { useScrollClamp } from '../../composables/useScrollClamp'
import { usePanelSize } from '../../composables/usePanelSize'
import FtCard from '../ft-card/ft-card.vue'
import FtEmbeddedProgress from '../FtEmbeddedProgress/FtEmbeddedProgress.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtListVideo from '../FtListVideo/FtListVideo.vue'
import FtPanelResizeHandle from '../FtPanelResizeHandle/FtPanelResizeHandle.vue'
import FtRetryImage from '../FtRetryImage.vue'
import FtWindowedListItem from '../FtWindowedListItem/FtWindowedListItem.vue'
import store from '../../store/index'
import { restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { updateScrollFade } from '../../helpers/scrollFade'
import { openButtonMenu } from '../../helpers/buttonMenu'
import { useCardContextMenu } from '../../composables/useCardContextMenu'
import {
  canOpenQueuedMediaInExternalPlayer,
  isPlainLeftClick,
  openQueuedItemInExternalPlayer,
  openQueuedMediaInExternalPlayer as openQueuedMediaInExternalPlayerHelper,
  queuedMediaOpensInExternalPlayer,
} from '../../helpers/externalMediaPlayer'
import { useIncognitoTab } from '../../tabs/TabContext'
import { getHistoryEntryProgress } from '../../helpers/history'
import { formatDurationAsTimestamp } from '../../helpers/utils'
import { queueItemListData } from '../../helpers/videoBadge'
import { isVideoId } from '../../../sharedUtils.js'

const phonePanelHeader = inject('phonePanelHeader', null)
const props = defineProps({
  fullscreenOverlay: { type: Boolean, default: false },
  // The video the Watch page shows, which a click on its queued copy doesn't reload
  currentVideoId: { type: String, default: null },
})
const emit = defineEmits(['pause-player', 'close'])
const { t, locale } = useI18n()

const items = computed(() => store.getters.getWatchQueue)
// Whole playlists can be queued, so only rows near the viewport mount their
// cards. The first ones mount right away to fill the list as it opens.
const INITIALLY_VISIBLE_ROWS = 10
const queueItems = useTemplateRef('queueItems')
/** The list's height from the sidebar panel's resize handle */
const listSize = usePanelSize('opentubex-queue-panel-height')
const queueContent = useTemplateRef('queueContent')
const contentElement = computed(() => queueContent.value?.$el ?? null)
const clampScroll = useScrollClamp(queueItems, contentElement, { onResize: () => updateScrollFade(queueItems.value) })
const reorderInstructionsId = useId()
const queueReorderStatus = ref('')
const queueDragHandles = new Map()
let queueAnnouncementSequence = 0

function getScrollTop() {
  return queueItems.value?.scrollTop ?? 0
}

function restoreScrollTop(position) {
  if (!queueItems.value) return
  restoreOverlayScrollTop(queueItems.value, position)
  clampScroll()
}

defineExpose({ getScrollTop, restoreScrollTop })

// Saved changes return as a new array; only a different order may cancel a drag.
const queueItemIds = computed(previous => {
  const ids = items.value.map(item => String(item.queueItemId))
  return previous?.length === ids.length && previous.every((id, index) => id === ids[index]) ? previous : ids
})
// Suppress TransitionGroup moves while the drag owns the row transforms.
const {
  draggedItemId, rowStyle,
  startPointerDrag, movePointerDrag, endPointerDrag, cancelPointerDrag,
} = useOrderedItemReorder({
  items: queueItemIds,
  rowSelector: '.queueItem',
  itemIdAttribute: 'data-queue-item-id',
  // A drag moves one video: the one whose removal leaves both orders equal.
  async updateItems(order) {
    const current = queueItemIds.value
    const index = order.findIndex((id, position) => id !== current[position])
    if (index === -1) return false
    const without = (ids, id) => ids.filter(other => other !== id)
    const unchangedWithout = id => {
      const remaining = without(current, id)
      return without(order, id).every((other, position) => other === remaining[position])
    }
    const id = unchangedWithout(order[index]) ? order[index] : current[index]
    const position = order.indexOf(id)
    const after = position > current.indexOf(id)
    const queueItemId = id => items.value.find(item => String(item.queueItemId) === id).queueItemId
    store.commit('moveVideoInWatchQueue', {
      queueItemId: queueItemId(id),
      targetQueueItemId: queueItemId(order[position + (after ? -1 : 1)]),
      after
    })
    return true
  },
  announceMoved(id, position) {
    const item = items.value.find(item => String(item.queueItemId) === id)
    if (item) {
      announceQueueReorder(t('Video.Queue Item Moved', {
        title: item.title, position: position + 1, total: items.value.length
      }))
    }
  }
})

function isYoutubeVideo(item) {
  return isVideoId(item.videoId)
}

/** @param {{ videoId: string, lengthSeconds?: number }} item */
function externalProgress(item) {
  return getHistoryEntryProgress(store.getters.getHistoryCacheById[item.videoId], item.lengthSeconds)
}

function playQueuedVideo(queueItemId, opensWatchPage = true) {
  emit('pause-player')
  const videoId = items.value.find(item => item.queueItemId === queueItemId)?.videoId
  remove(queueItemId)
  // External players, native download playback and the current video load no Watch page to take it.
  if (videoId && opensWatchPage && videoId !== props.currentVideoId) store.commit('setPlayedQueueVideoId', videoId)
}

const isIncognitoTab = useIncognitoTab()

function playExternalQueuedVideo(queueItemId, event) {
  // The link prevents the default action itself, so this checks the mode instead.
  const item = items.value.find(item => item.queueItemId === queueItemId)
  if (!queuedMediaOpensInExternalPlayer(item) && isPlainLeftClick(event)) {
    playQueuedVideo(queueItemId)
  }
}

/** This runs before the link navigates. */
async function openQueuedMediaInExternalPlayer(queueItemId, event) {
  const item = items.value.find(item => item.queueItemId === queueItemId)
  if (!queuedMediaOpensInExternalPlayer(item)) return
  emit('pause-player')
  // Without pausing again, which could pause a video started in the meantime
  if (await openQueuedMediaInExternalPlayerHelper(item, event, isIncognitoTab.value)) {
    remove(queueItemId)
  }
}

// Touch layouts get a full-size target, matching the drag handle.
const touchLayout = usePhoneLayout('(width <= 600px), (pointer: coarse)')
const queueItemMenuPadding = computed(() => touchLayout.value ? 15 : 6)

const queueItemMenuButtons = new Map()
const openMenuQueueItemId = ref(null)
// The menu button is optional, so right-click and long-press menus offer these actions too.
function queueItemActions(queueItemId) {
  const index = items.value.findIndex(item => item.queueItemId === queueItemId)
  if (index === -1) return []
  const item = items.value[index]
  return [
    ...(canOpenQueuedMediaInExternalPlayer(item)
      ? [{
          label: t('Video.External Player.OpenInTemplate', { externalPlayer: store.getters.getExternalPlayer }),
          icon: ['fas', 'external-player'],
          enabled: true,
          run: () => {
            emit('pause-player')
            openQueuedItemInExternalPlayer(item, isIncognitoTab.value)
          },
        }]
      : []),
    { label: t('User Playlists.Move Video Up'), icon: ['fas', 'arrow-up'], enabled: index > 0, run: () => moveWithKeyboard(queueItemId, -1) },
    { label: t('User Playlists.Move Video Down'), icon: ['fas', 'arrow-down'], enabled: index < items.value.length - 1, run: () => moveWithKeyboard(queueItemId, 1) },
    { label: t('Video.Remove Video from Queue'), icon: ['fas', 'trash'], enabled: true, run: () => remove(queueItemId) },
  ]
}
const queueItemMenuItems = computed(() => queueItemActions(openMenuQueueItemId.value))

function queueItemTitle(queueItemId) {
  return items.value.find(item => item.queueItemId === queueItemId)?.title ?? t('Video.More Options')
}

function setQueueItemMenuButton(queueItemId, component) {
  if (component) {
    queueItemMenuButtons.set(queueItemId, component)
  } else {
    queueItemMenuButtons.delete(queueItemId)
  }
}

function openQueueItemMenu(queueItemId) {
  openMenuQueueItemId.value = queueItemId
  openButtonMenu(queueItemMenuButtons.get(queueItemId).$el.querySelector('button'), queueItemMenuItems, queueItemTitle(queueItemId))
}

// Media from other sites has no video menu, so a right click or long press opens the queue actions.
const {
  startMenuHold, moveMenuHold, cancelMenuHold, handleMenuHoldDragStart, openContextMenu, handleMenuKeydown,
} = useCardContextMenu({
  items: queueItemMenuItems,
  title: () => queueItemTitle(openMenuQueueItemId.value),
  beforeOpen(event) {
    const id = event.target.closest('[data-queue-item-id]')?.dataset.queueItemId
    openMenuQueueItemId.value = items.value.find(item => String(item.queueItemId) === id)?.queueItemId ?? null
  },
})

function closeQueueItemMenu() {
  window.dispatchEvent(new CustomEvent('opentubex:close-context-menu', { detail: queueItemMenuItems }))
}
// Close the menu if another window removed its video.
watch(() => queueItemMenuItems.value.length === 0, removed => { if (removed) closeQueueItemMenu() })
onBeforeUnmount(closeQueueItemMenu)

function move(queueItemId, offset) {
  const index = items.value.findIndex(item => item.queueItemId === queueItemId)
  const target = items.value[index + offset]
  if (index === -1 || !target) return
  store.commit('moveVideoInWatchQueue', {
    queueItemId,
    targetQueueItemId: target.queueItemId,
    after: offset > 0
  })
}

function setQueueDragHandle(queueItemId, element) {
  if (element) {
    queueDragHandles.set(queueItemId, element)
  } else {
    queueDragHandles.delete(queueItemId)
  }
}

async function announceQueueReorder(message) {
  const sequence = ++queueAnnouncementSequence
  queueReorderStatus.value = ''
  await nextTick()

  if (sequence === queueAnnouncementSequence) {
    queueReorderStatus.value = message
  }
}

async function moveWithKeyboard(queueItemId, offset) {
  const currentIndex = items.value.findIndex(item => item.queueItemId === queueItemId)
  if (currentIndex === -1) {
    return
  }

  const item = items.value[currentIndex]
  const total = items.value.length
  const targetIndex = currentIndex + offset
  if (targetIndex < 0 || targetIndex >= total) {
    const message = offset < 0
      ? t('Video.Queue Item Cannot Move Up', { title: item.title, total })
      : t('Video.Queue Item Cannot Move Down', { title: item.title, total })
    await announceQueueReorder(message)
    return
  }

  move(queueItemId, offset)
  await nextTick()
  queueDragHandles.get(queueItemId)?.focus({ preventScroll: true })
  await announceQueueReorder(t('Video.Queue Item Moved', {
    title: item.title,
    position: targetIndex + 1,
    total
  }))
}

function remove(queueItemId) {
  store.commit('removeVideoFromWatchQueue', queueItemId)
}

function clearQueue() {
  store.commit('clearWatchQueue')
}

const showPlaylists = computed(() => !store.getters.getHidePlaylists)
// Local playlists only hold YouTube videos, so other downloaded media stays queued only.
const playlistVideos = computed(() => items.value
  .filter(isYoutubeVideo)
  .map(item => ({
    videoId: item.videoId,
    title: item.title,
    author: item.author,
    authorId: item.authorId,
    lengthSeconds: item.lengthSeconds ?? '',
    published: item.published,
    ...(item.viewCount != null ? { viewCount: item.viewCount } : {}),
    premiereDate: item.premiereDate,
    premiereTimestamp: item.premiereTimestamp,
    isMembersOnly: item.isMembersOnly,
    ...(item.isMusic === true ? { isMusic: true } : {}),
  })))

function saveToPlaylist() {
  store.dispatch('showAddToPlaylistPromptForManyVideos', { videos: playlistVideos.value })
}

const showSaveQueue = computed(() => showPlaylists.value && playlistVideos.value.length > 0)

const queueHeader = useTemplateRef('queueHeader')
const queueLabel = useTemplateRef('queueLabel')

// Keep the fullscreen dock header in one row like the other docks: hide the
// title icon, then the clear label, then the count, before the title has to
// truncate.
function fitHeader() {
  const header = queueHeader.value
  const label = queueLabel.value
  if (!header || !label) return
  if (!props.fullscreenOverlay) {
    delete header.dataset.compact
    return
  }
  // Compare unrounded widths, as a fractional overflow already shows an
  // ellipsis. The tolerance only absorbs float noise from zoom and transforms;
  // a real overflow is at least one layout unit (1/64 device pixel).
  const text = document.createRange()
  text.selectNodeContents(label)
  let titleWidth = -1
  for (let level = 0; level <= 3; level++) {
    header.dataset.compact = String(level)
    const width = label.getBoundingClientRect().width
    if (text.getBoundingClientRect().width - width < 0.001) return
    // A count below the title, as in portrait sheets, takes no room from it.
    if (level === 3 && width - titleWidth < 0.001) header.dataset.compact = '2'
    titleWidth = width
  }
}

// Only the header is observed, as fitting it never changes its own size.
const headerResizeObserver = new ResizeObserver(fitHeader)
watch(queueHeader, (header, previous) => {
  if (previous) headerResizeObserver.unobserve(previous)
  if (header) headerResizeObserver.observe(header)
})
watch([
  () => props.fullscreenOverlay, () => items.value.length, showSaveQueue, locale, () => store.getters.getAppFont
], fitHeader, { flush: 'post' })
// A web font that finishes loading changes the title width, not the header's.
document.fonts.addEventListener('loadingdone', fitHeader)
onBeforeUnmount(() => {
  headerResizeObserver.disconnect()
  document.fonts.removeEventListener('loadingdone', fitHeader)
})
</script>

<style scoped src="./WatchVideoQueue.scss" lang="scss" />
