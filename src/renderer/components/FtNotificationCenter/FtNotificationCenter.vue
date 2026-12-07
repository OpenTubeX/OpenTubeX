<template>
  <FtIconButton
    ref="button"
    class="notificationCenter"
    :class="{ wiggle }"
    :data-unread-count="unreadCount > 0 ? (unreadCount > 99 ? '99+' : unreadCount) : null"
    :title="buttonLabel"
    :icon="icon"
    :theme="null"
    :size="20"
    force-dropdown
    mobile-sheet
    dropdown-portal
    animated-dropdown
    dropdown-position-x="left"
    dropdown-class="notificationCenterDropdown"
    @dropdown-open="handleOpen"
    @animationend="wiggle = false"
    @animationcancel="wiggle = false"
  >
    <template #dropdown-header>
      <header class="notificationCenterHeader">
        <h2>{{ t('Notification Center.Notifications') }}</h2>
        <div class="notificationActions">
          <button
            v-for="action in headerActions"
            :key="action.label"
            type="button"
            :aria-label="action.label"
            :title="action.label"
            @click="action.run"
          >
            <FtIcon
              :icon="action.icon"
              aria-hidden="true"
            />
          </button>
        </div>
      </header>
    </template>
    <FtMobileSheet
      v-if="phoneLayout"
      :open="sheetOpen"
      :title="t('Notification Center.Notifications')"
      @close="sheetOpen = false"
      @closed="button?.hideDropdown()"
    >
      <template #actions>
        <button
          v-for="action in headerActions"
          :key="action.label"
          type="button"
          :aria-label="action.label"
          @click="action.run"
        >
          <FtIcon
            :icon="action.icon"
            aria-hidden="true"
          />
        </button>
      </template>
      <div
        ref="sheetScroller"
        v-overlay-scrollbars
        class="notificationSheetScroller"
      >
        <div ref="sheetContent">
          <FtNotificationList
            :entries="entries"
            :now="openedAt"
            @open="openEntry"
            @opened-in-tab="openedInTab"
            @mark-read="markRead"
            @remove="remove"
          />
        </div>
      </div>
    </FtMobileSheet>
    <FtNotificationList
      v-else
      :entries="entries"
      :now="openedAt"
      @open="openEntry"
      @opened-in-tab="openedInTab"
      @mark-read="markRead"
      @remove="remove"
    />
  </FtIconButton>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import FtIconButton from '../FtIconButton/FtIconButton.vue'
import { whenStartupSplashHidden } from '../../helpers/startupSplash'
import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { useScrollClamp } from '../../composables/useScrollClamp'
import { isAppHidden } from '../../helpers/appVisibility'
import { addAndroidNotificationsQueuedListener } from '../../helpers/androidSubscriptionRefresh'
import {
  collectNotificationHistory,
  notificationHistory,
  openNotificationEntry,
  showInAppNotification
} from '../../helpers/notificationHistory'
import { isReducedMotionEnabled } from '../../helpers/reducedMotion'

const loadMobileSheet = () => import('../FtMobileSheet/FtMobileSheet.vue')
const loadNotificationList = () => import('./FtNotificationList.vue')
const FtMobileSheet = defineAsyncComponent(loadMobileSheet)
const FtNotificationList = defineAsyncComponent(loadNotificationList)
whenStartupSplashHidden(() => {
  loadMobileSheet().catch(() => {})
  loadNotificationList().catch(() => {})
})

const { t } = useI18n()
const phoneLayout = usePhoneLayout()
const button = useTemplateRef('button')
useScrollClamp(useTemplateRef('sheetScroller'), useTemplateRef('sheetContent'))

/** @type {import('vue').ShallowRef<import('../../../notificationHistory').NotificationHistoryEntry[]>} */
const entries = shallowRef([])
const openedAt = ref(Date.now())
const sheetOpen = ref(true)

const unreadCount = computed(() => entries.value.filter(entry => !entry.read).length)
const icon = computed(() => {
  if (unreadCount.value > 0) return ['fas', 'bell']
  return ['fas', entries.value.length > 0 ? 'bell-plain' : 'bell-outline']
})
const wiggle = ref(false)
const buttonLabel = computed(() => unreadCount.value > 0
  ? t('Notification Center.Notifications With Unread', { count: unreadCount.value })
  : t('Notification Center.Notifications'))

const headerActions = computed(() => [
  unreadCount.value > 0 && {
    label: t('Notification Center.Mark All as Read'),
    icon: ['fas', 'check-double'],
    run: event => markRead(null, event)
  },
  entries.value.length > 0 && {
    label: t('Notification Center.Clear All'),
    icon: ['fas', 'trash'],
    run: clear
  }
].filter(Boolean))

/**
 * Buttons disappear once their action is done. Keeping focus inside keeps the dropdown open.
 * @param {MouseEvent} event
 */
function keepFocus(event) {
  event.currentTarget.closest('.iconDropdown, .mobileSheet')?.focus()
}

async function handleOpen() {
  sheetOpen.value = true
  openedAt.value = Date.now()
  await collectNotificationHistory()
}

/**
 * Changes made here that the history has not confirmed yet. The list shows
 * them right away instead of after the round trip, and keeps them in updates
 * that were already on their way, so a cleared entry does not come back.
 */
const pendingReads = new Set()
const pendingRemovals = new Set()

/**
 * @param {import('../../../notificationHistory').NotificationHistoryEntry[]} value
 * @returns {import('../../../notificationHistory').NotificationHistoryEntry[]}
 */
function applyPendingChanges(value) {
  if (pendingReads.size === 0 && pendingRemovals.size === 0) return value
  return value
    .filter(entry => !pendingRemovals.has(entry.id))
    .map(entry => !entry.read && pendingReads.has(entry.id) ? { ...entry, read: true } : entry)
}

/**
 * @param {Set<string>} pending
 * @param {string[]} ids
 * @param {() => Promise<unknown>} save
 */
function trackPendingChange(pending, ids, save) {
  ids.forEach(id => pending.add(id))
  setEntries(entries.value)
  save()
    .finally(() => ids.forEach(id => pending.delete(id)))
    // The list would keep showing a change that was not saved.
    .catch(async (error) => {
      console.error('Failed to update the notification history', error)
      setEntries(await notificationHistory.list())
    })
}

/**
 * @param {import('../../../notificationHistory').NotificationHistoryEntry | null} entry Null marks every entry read.
 * @param {MouseEvent} event
 */
function markRead(entry, event) {
  keepFocus(event)
  const ids = entry ? [entry.id] : entries.value.filter(item => !item.read).map(item => item.id)
  trackPendingChange(pendingReads, ids, () => notificationHistory.markRead(entry?.id))
}

/**
 * @param {import('../../../notificationHistory').NotificationHistoryEntry} entry
 * @param {MouseEvent} event
 */
function remove(entry, event) {
  keepFocus(event)
  trackPendingChange(pendingRemovals, [entry.id], () => notificationHistory.remove(entry.id))
}

/** @param {MouseEvent} event */
function clear(event) {
  keepFocus(event)
  trackPendingChange(pendingRemovals, entries.value.map(entry => entry.id), () => notificationHistory.clear())
}

/** @param {import('../../../notificationHistory').NotificationHistoryEntry} entry */
function openEntry(entry) {
  button.value?.hideDropdown()
  openNotificationEntry(entry)
}

/**
 * Background tabs from middle clicks leave the list open for more.
 * @param {import('../../../notificationHistory').NotificationHistoryEntry} entry
 * @param {MouseEvent} event
 */
function openedInTab(entry, event) {
  if (event.type === 'click') button.value?.hideDropdown()
  if (!entry.read) notificationHistory.markRead(entry.id)
}

function handleVisibilityChange() {
  if (!isAppHidden()) collectNotificationHistory()
}

// Notifications collected while the bell loads are not new to the user.
let loaded = false

/** @param {import('../../../notificationHistory').NotificationHistoryEntry[]} value */
function setEntries(value) {
  value = applyPendingChanges(value)
  if (loaded && !isReducedMotionEnabled()) {
    const known = new Set(entries.value.map(entry => entry.id))
    if (value.some(entry => !entry.read && !known.has(entry.id))) wiggle.value = true
  }
  entries.value = value
}

let removeListener = null
let removeInAppListener = null
let unmounted = false
onMounted(async () => {
  let updated = false
  removeListener = notificationHistory.onUpdated(value => {
    updated = true
    setEntries(value)
  })
  if (process.env.IS_ELECTRON) removeInAppListener = window.ftElectron.notificationHistory.onShowInApp(showInAppNotification)
  if (process.env.IS_CAPACITOR) {
    addAndroidNotificationsQueuedListener(collectNotificationHistory).then(remove => {
      if (unmounted) remove()
      else removeInAppListener = remove
    }).catch(error => console.error('Failed to listen for queued notifications', error))
  }
  document.addEventListener('visibilitychange', handleVisibilityChange)
  await collectNotificationHistory()
  const initial = await notificationHistory.list()
  if (!updated) entries.value = applyPendingChanges(initial)
  loaded = true
})
onBeforeUnmount(() => {
  unmounted = true
  removeListener?.()
  removeInAppListener?.()
  document.removeEventListener('visibilitychange', handleVisibilityChange)
})
</script>

<style scoped src="./FtNotificationCenter.css" />
<style src="./FtNotificationCenterDropdown.css" />
