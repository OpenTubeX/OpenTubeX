<template>
  <Transition
    name="notificationList"
    mode="out-in"
    @enter="finishTransition"
    @before-leave="makeInert"
    @leave="finishTransition"
  >
    <TransitionGroup
      v-if="entries.length > 0"
      tag="ul"
      name="notificationRow"
      class="notificationList"
      @before-leave="makeInert"
      @leave="finishTransition"
    >
      <li
        v-for="entry in entries"
        :key="entry.id"
        class="notificationRow"
        :class="{ unread: !entry.read }"
        @pointerdown="startSwipe(entry, $event)"
        @pointermove="moveSwipe"
        @pointerup="finishSwipe"
        @pointercancel="cancelSwipe"
        @dragstart="handleDragStart"
        @pointerenter="reachedIds.add(entry.id)"
        @focusin="reachedIds.add(entry.id)"
      >
        <component
          :is="opensTab(entry) ? RouterLink : 'button'"
          :type="opensTab(entry) ? null : 'button'"
          :to="opensTab(entry) ? { path: entry.path, query: entry.query } : null"
          :data-tab-title="opensTab(entry) ? getNotificationTabTitle(entry) : null"
          :data-menu-title="opensTab(entry) ? entry.title : null"
          :data-has-playlist-button="hasVideoActions(entry) || null"
          class="notificationEntry"
          @click.capture="handleClick(entry, $event)"
          @auxclick="handleAuxClick(entry, $event)"
        >
          <span
            v-if="entry.thumbnail && showThumbnails"
            class="notificationThumbnail"
            @pointerenter="previewUpload($event, entry)"
            @pointerleave="hoverPlayback.stop"
          >
            <FtRetryImage
              :src="entry.thumbnail"
              sizes="112px"
              :class="{ blur: blurThumbnails }"
              :fallback-icon="NOTIFICATION_KIND_ICONS[entry.kind]"
              loading="lazy"
              alt=""
            />
            <FtIcon
              class="thumbnailKind"
              :icon="NOTIFICATION_KIND_ICONS[entry.kind]"
            />
            <!-- Like on video cards, the thumbnail shows how far its video or episode was watched -->
            <FtEmbeddedProgress
              v-if="getProgress(entry) > 0"
              class="thumbnailProgress"
              :progress="getProgress(entry) * 100"
              :corner-radius="8 * store.getters.getUiRoundness / 100"
              :line-width="3"
            />
          </span>
          <FtIcon
            v-else
            class="notificationKind"
            :icon="NOTIFICATION_KIND_ICONS[entry.kind]"
          />
          <span class="notificationText">
            <strong dir="auto">{{ entry.title }}</strong>
            <span
              class="notificationBody"
              dir="auto"
              :title="entry.body"
              data-title-tooltip-truncated
            >{{ entry.body }}</span>
            <time
              :datetime="new Date(entry.createdAt).toISOString()"
              :title="formatFullDate(entry.createdAt)"
            >{{ getRelativeTimeFromDate(entry.createdAt, true, true, now) }}</time>
          </span>
        </component>
        <FtNotificationVideoActions
          v-if="hasVideoActions(entry) && mountsVideoActions(entry)"
          :entry="entry"
          :on-thumbnail="Boolean(entry.thumbnail && showThumbnails)"
          @opened-in-tab="emit('opened-in-tab', entry, true)"
        />
        <button
          v-if="!entry.read"
          type="button"
          class="entryAction"
          :aria-label="t('Notification Center.Mark as Read')"
          :title="t('Notification Center.Mark as Read')"
          @click="emit('mark-read', entry, $event)"
        >
          <FtIcon
            :icon="['fas', 'check']"
          />
        </button>
        <button
          v-else
          type="button"
          class="entryAction"
          :aria-label="t('Notification Center.Clear')"
          :title="t('Notification Center.Clear')"
          @click="emit('remove', entry, $event)"
        >
          <FtIcon
            :icon="['fas', 'xmark']"
          />
        </button>
      </li>
    </TransitionGroup>
    <FtStatusMessage
      v-else
      class="notificationsEmpty"
      small
      tone="neutral"
      :icon="['fas', 'bell-outline']"
      :message="t('Notification Center.Empty')"
      :description="t('Notification Center.Empty Hint')"
    />
  </Transition>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, onBeforeUnmount, shallowReactive } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import FtEmbeddedProgress from '../FtEmbeddedProgress/FtEmbeddedProgress.vue'
import FtNotificationVideoActions from './FtNotificationVideoActions.vue'
import FtRetryImage from '../FtRetryImage.vue'
import FtStatusMessage from '../FtStatusMessage/FtStatusMessage.vue'
import { useEarlyHistoryEntries } from '../../composables/useEarlyHistoryEntries'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { useThumbnailPlayback } from '../../composables/useThumbnailPlayback'
import store from '../../store/index'

import { finishTransition } from '../../helpers/animationSpeed'
import { formatDateTime } from '../../helpers/dateFormat'
import { createFrameWrite } from '../../helpers/frameWrite'
import { getRelativeTimeFromDate, openInternalPath } from '../../helpers/utils'
import { getHistoryEntryProgress } from '../../helpers/history'
import { getNotificationHistoryId, getNotificationTabTitle, NOTIFICATION_KIND_ICONS } from '../../helpers/notificationHistory'
import { VIEW_NOTIFICATION_PATHS } from '../../../notificationHistory'

const props = defineProps({
  /** @type {import('vue').PropType<import('../../../notificationHistory').NotificationHistoryEntry[]>} */
  entries: { type: Array, required: true },
  now: { type: Number, required: true }
})
const emit = defineEmits(['open', 'opened-in-tab', 'mark-read', 'remove'])
const hoverPlayback = useThumbnailPlayback()
const { locale, t } = useI18n()
// Entries keep the thumbnails they were shown with; current settings still apply.
const showThumbnails = computed(() => store.getters.getThumbnailPreference !== 'hidden')
const blurThumbnails = computed(() => store.getters.getBlurThumbnails)

/** @param {number} timestamp */
function formatFullDate(timestamp) {
  return formatDateTime(
    timestamp,
    locale.value,
    store.getters.getDateFormat,
    { year: 'numeric', month: 'numeric', day: 'numeric' },
    { hour: 'numeric', minute: 'numeric', second: 'numeric' },
    store.getters.getTimeFormat
  )
}

const phoneLayout = usePhoneLayout()
const coarsePointer = usePhoneLayout('(pointer: coarse)')
// Phones, TVs and touch screens, whose fingers need larger buttons, show these in the menu instead.
const showVideoActions = computed(() => !process.env.IS_CAPACITOR && !phoneLayout.value && !coarsePointer.value && !store.getters.getTvLayout)

/** @param {import('../../../notificationHistory').NotificationHistoryEntry} entry */
function hasVideoActions(entry) {
  return showVideoActions.value && getNotificationHistoryId(entry) !== null
}

/** The entries that the pointer or focus has reached. */
const reachedIds = shallowReactive(new Set())
const canHover = window.matchMedia('(hover: hover)').matches

/**
 * Buttons on every row would slow down opening a long list, so only those that can be seen mount.
 * @param {import('../../../notificationHistory').NotificationHistoryEntry} entry
 */
function mountsVideoActions(entry) {
  return !canHover || reachedIds.has(entry.id) || store.getters.getQuickBookmarkVideoIds.has(getNotificationHistoryId(entry))
}

/**
 * How far the video or feed item that a notification opens was watched, from 0 to 1.
 * @param {import('../../../notificationHistory').NotificationHistoryEntry} entry
 */
function getProgress(entry) {
  const id = getNotificationHistoryId(entry)
  return id ? getHistoryEntryProgress(store.getters.getHistoryCacheById[id]) : 0
}

useEarlyHistoryEntries(() => props.entries.map(getNotificationHistoryId))

function previewUpload(event, entry) {
  if (entry.kind !== 'video' && entry.kind !== 'short') return
  const videoId = getNotificationHistoryId(entry)
  if (videoId) hoverPlayback.start(event, { videoId, isShort: entry.kind === 'short' })
}

/**
 * Entries that open a page are links, which have a context menu and open in
 * tabs. Those that lead to a view of the app, like the downloads, have no page to open.
 * @param {import('../../../notificationHistory').NotificationHistoryEntry} entry
 */
function opensTab(entry) {
  return !VIEW_NOTIFICATION_PATHS.includes(entry.path)
}

/**
 * Keeps dismissed notifications out of reach while they animate away. Keeping
 * their focus inside keeps the dropdown open.
 * @param {HTMLElement} element
 */
function makeInert(element) {
  if (element.contains(document.activeElement)) element.closest('.iconDropdown, .mobileSheet')?.focus()
  element.inert = true
}

/** Flicks dismiss by the speed over this many milliseconds before release. */
const FLICK_WINDOW = 100

/**
 * Touch and pen swipes dismiss a notification sideways, like the system's do. Vertical
 * movement keeps scrolling the list.
 * @type {{ entry: import('../../../notificationHistory').NotificationHistoryEntry, id: number, x: number, y: number, samples: { time: number, offset: number }[], locked: boolean, held: boolean, width: number } | null}
 */
let swipe = null
/**
 * The row whose swipe just ended. The released finger can still click the
 * entry or button under it, so the row drops its next click, until the next press.
 * @type {HTMLElement | null}
 */
let swipedRow = null
/** The row follows the latest swipe position once per frame. */
const swipeWrite = createFrameWrite()

/**
 * @param {HTMLElement} row
 * @param {number} offset
 * @param {number} width
 */
function placeSwipedRow(row, offset, width) {
  row.style.translate = `${offset}px 0`
  row.style.opacity = String(Math.max(0.2, 1 - Math.abs(offset) / width))
}

/**
 * @param {import('../../../notificationHistory').NotificationHistoryEntry} entry
 * @param {PointerEvent} event
 */
function startSwipe(entry, event) {
  // A swipe this one replaces must not move its row afterward.
  swipeWrite.cancel()
  swipedRow?.removeEventListener('click', suppressSwipeClick, true)
  swipedRow = null
  // A new primary pointer replaces a swipe that lost its row, as when the
  // entry was removed elsewhere during it.
  // Some Android input reports no pointer type, so only the mouse is left out.
  if (event.pointerType === 'mouse' || !event.isPrimary) return
  swipe = { entry, id: event.pointerId, x: event.clientX, y: event.clientY, samples: [{ time: event.timeStamp, offset: 0 }], locked: false, held: false, width: 0 }
}

/** @param {PointerEvent} event */
function moveSwipe(event) {
  if (swipe?.id !== event.pointerId) return
  const row = /** @type {HTMLElement} */ (event.currentTarget)
  const offset = event.clientX - swipe.x
  if (!swipe.locked) {
    if (swipe.held) return
    const vertical = Math.abs(event.clientY - swipe.y)
    if (vertical > 10 && vertical >= Math.abs(offset)) {
      swipe = null
      return
    }
    if (Math.abs(offset) < 10) return
    swipe.locked = true
    // Read before any write, as reading it after each move would force a layout.
    swipe.width = row.offsetWidth
    row.setPointerCapture(event.pointerId)
    row.dataset.swipe = 'dragging'
  }
  swipe.samples = swipe.samples.filter(sample => event.timeStamp - sample.time <= FLICK_WINDOW)
  swipe.samples.push({ time: event.timeStamp, offset })
  const { width } = swipe
  swipeWrite.schedule(() => placeSwipedRow(row, offset, width))
}

/** A held finger opens the entry's menu, so its later movement is no swipe. */
function holdSwipe() {
  if (swipe && !swipe.locked && opensTab(swipe.entry)) swipe.held = true
}
// The app stops the event in the document's capture phase, before it reaches the row.
window.addEventListener('contextmenu', holdSwipe, true)
onBeforeUnmount(() => window.removeEventListener('contextmenu', holdSwipe, true))

/** @param {PointerEvent} event */
function finishSwipe(event) {
  if (swipe?.id !== event.pointerId) return
  const { entry, locked, samples, width } = swipe
  const offset = event.clientX - swipe.x
  swipe = null
  if (!locked) return
  const row = /** @type {HTMLElement} */ (event.currentTarget)
  // The row leaves or settles from where the finger released it.
  swipeWrite.cancel()
  placeSwipedRow(row, offset, width)
  swipedRow = row
  row.addEventListener('click', suppressSwipeClick, true)
  // A finger held still before release is no longer flicking.
  const start = samples.find(sample => event.timeStamp - sample.time <= FLICK_WINDOW)
  const velocity = start ? (offset - start.offset) / Math.max(1, event.timeStamp - start.time) : 0
  const flicked = Math.abs(offset) > 24 && Math.abs(velocity) > 0.3 && Math.sign(velocity) === Math.sign(offset)
  if (Math.abs(offset) > width * 0.35 || flicked) {
    // The row leaves from where the finger released it, in the swiped direction.
    row.style.setProperty('--dismiss-direction', String(Math.sign(offset)))
    delete row.dataset.swipe
    emit('remove', entry, event)
  } else {
    settle(row)
  }
}

/** @param {PointerEvent} event */
function cancelSwipe(event) {
  if (swipe?.id !== event.pointerId) return
  const { locked } = swipe
  swipe = null
  swipeWrite.cancel()
  if (locked) settle(/** @type {HTMLElement} */ (event.currentTarget))
}

/**
 * A held finger opens the entry's menu. Android would also drag the link,
 * which ends a swipe too. Only the mouse, which never swipes, drags links.
 * @param {DragEvent} event
 */
function handleDragStart(event) {
  if (swipe) event.preventDefault()
}

/** @param {HTMLElement} row */
function settle(row) {
  row.dataset.swipe = 'settling'
  row.style.translate = ''
  row.style.opacity = ''
  row.addEventListener('transitionend', () => { if (row.dataset.swipe === 'settling') delete row.dataset.swipe }, { once: true })
}

/** @param {MouseEvent} event */
function suppressSwipeClick(event) {
  // Keyboard and assistive technology activations have no click count.
  if (event.detail === 0) return
  event.currentTarget.removeEventListener('click', suppressSwipeClick, true)
  swipedRow = null
  event.preventDefault()
  event.stopPropagation()
}

/**
 * Opens Ctrl or Cmd clicks in a new tab, like the app's link shortcuts, which
 * never see clicks inside the dropdown.
 * @param {import('../../../notificationHistory').NotificationHistoryEntry} entry
 * @param {MouseEvent} event
 */
function handleClick(entry, event) {
  const ctrlOrCmdPressed = process.platform === 'darwin' ? event.metaKey : event.ctrlKey
  if (opensTab(entry) && ctrlOrCmdPressed && !event.altKey) {
    event.preventDefault()
    // Like in browsers, Ctrl/Cmd+click opens a background tab unless the user chose to switch to new tabs
    const background = !event.shiftKey && store.getters.getOpenNewTabsInBackground
    // Like plain clicks, but a new window or background tab leaves this one's settings open.
    if (!event.shiftKey && !background) store.dispatch('hideSettingsWindow')
    openInternalPath({ path: entry.path, query: entry.query, title: getNotificationTabTitle(entry), doCreateNewWindow: event.shiftKey, doCreateNewTab: !event.shiftKey, makeActive: !background, morphFrom: event.currentTarget })
    emit('opened-in-tab', entry, background)
    return
  }
  event.preventDefault()
  emit('open', entry)
}

/**
 * Only the desktop app opens middle clicks on internal links in background tabs.
 * @param {import('../../../notificationHistory').NotificationHistoryEntry} entry
 * @param {MouseEvent} event
 */
function handleAuxClick(entry, event) {
  if (process.env.IS_ELECTRON && opensTab(entry) && event.button === 1) emit('opened-in-tab', entry, true)
}
</script>

<style scoped src="./notificationRow.css" />
<style scoped src="./FtNotificationList.css" />
