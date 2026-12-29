<template>
  <slot
    :active-session="activeSession"
    :active-tabs="activeTabs"
    :panel-attributes="panelAttributes"
    :device-tab-attributes="deviceTabAttributes"
    :is-active-session="isActiveSession"
    :confirm-open-all="confirmOpenAll"
    :confirm-delete="confirmDelete"
    :delete-label="deleteLabel"
    :open-tab="openTab"
  />
  <FtPrompt
    v-if="sessionToOpen"
    :busy="isOpeningSession"
    :card-class="promptClass"
    :label="t('Settings.Sync Settings.Open All Tabs Confirmation')"
    :extra-labels="[formatDeviceSessionLabel(sessionToOpen, t)]"
    :option-names="[t('Settings.Sync Settings.Open All Tabs'), t('Cancel')]"
    :option-values="['open', 'cancel']"
    :option-icons="[['fas', 'folder-open'], ['fas', 'xmark']]"
    autosize
    @click="handleOpenAllPrompt"
  />
  <FtPrompt
    v-if="sessionToDelete"
    :card-class="promptClass"
    :label="t('Delete')"
    :extra-labels="[formatDeviceSessionLabel(sessionToDelete, t)]"
    :option-names="[t('Delete'), t('Cancel')]"
    :option-values="['delete', 'cancel']"
    :option-icons="[['fas', 'trash'], ['fas', 'xmark']]"
    is-first-option-destructive
    autosize
    @click="handleDeletePrompt"
  />
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useChannelTabAvatars } from '../../composables/useChannelTabAvatars'
import { formatDeviceSessionLabel } from '../../helpers/sync-sessions'
import { showToast } from '../../helpers/utils'
import store from '../../store/index'
import { getSyncedTabPreview } from '../../tabs/tabPreview'
import FtPrompt from '../FtPrompt/FtPrompt.vue'

/**
 * The tabs of the user's other devices: which device's tabs show, keyboard
 * navigation between devices, opening tabs, and the confirmations for opening
 * all of a device's tabs or deleting them. Each organizer lays the panel out
 * in its default slot.
 */

const props = defineProps({
  /**
   * The other devices' sessions. A session's `visibleTabs`, such as the tabs
   * that match a search, replace its `tabs` in the list, while Open All still
   * opens every tab.
   */
  sessions: { type: Array, required: true },
  promptClass: { type: String, default: undefined },
  // Listeners as props, since deleting the last session can unmount the
  // panel before the deletion finishes, and an unmounted panel emits nothing.
  onOpened: { type: Function, default: undefined },
  onDeleted: { type: Function, default: undefined },
})
/** Whether a confirmation shows, which the organizer has to stay inert for */
const promptOpen = defineModel('promptOpen', { type: Boolean, default: false })
/**
 * The chosen device's session, as `syncDeviceId:sessionId`. The organizer
 * keeps it, since the panel goes away while a search hides every synced tab
 * or the open tabs show instead.
 */
const selectedKey = defineModel('selectedKey', { type: String, default: null })

const { t } = useI18n()
const idPrefix = `synced-session-${useId().replaceAll(':', '')}`
const panelId = `${idPrefix}-panel`
const sessionToOpen = ref(null)
const sessionToDelete = ref(null)
const isOpeningSession = ref(false)

const activeSession = computed(() => (
  props.sessions.find(session => sessionKey(session) === selectedKey.value) ?? props.sessions[0] ?? null
))
const activeIndex = computed(() => Math.max(0, props.sessions.indexOf(activeSession.value)))
const activeTabs = computed(() => (
  (activeSession.value?.visibleTabs ?? activeSession.value?.tabs ?? []).map(getSyncedTabPreview)
))
const panelAttributes = computed(() => ({
  id: panelId,
  role: 'tabpanel',
  'aria-labelledby': deviceTabId(activeIndex.value),
}))
const deleteLabel = computed(() => (
  activeSession.value ? `${t('Delete')}: ${formatDeviceSessionLabel(activeSession.value, t)}` : ''
))
useChannelTabAvatars(activeTabs)

// Synchronously, since deleting the last session unmounts the panel in the
// same render that closes its confirmation.
watch(() => sessionToOpen.value !== null || sessionToDelete.value !== null, open => {
  promptOpen.value = open
}, { immediate: true, flush: 'sync' })
onBeforeUnmount(() => {
  promptOpen.value = false
})

function sessionKey(session) {
  return `${session.syncDeviceId}:${session.sessionId}`
}

function deviceTabId(index) {
  return `${idPrefix}-tab-${index}`
}

function isActiveSession(session) {
  return session === activeSession.value
}

/**
 * @param {object} session
 * @param {number} index
 */
function deviceTabAttributes(session, index) {
  const active = isActiveSession(session)
  return {
    id: deviceTabId(index),
    role: 'tab',
    'aria-controls': panelId,
    'aria-selected': active,
    tabindex: active ? 0 : -1,
    onClick: () => selectSession(session),
    onKeydown: event => handleDeviceTabKeydown(event, index),
  }
}

/** @param {KeyboardEvent} event */
function handleDeviceTabKeydown(event, index) {
  // Alt+Left and Alt+Right navigate back and forward
  if (event.altKey) return
  const rtl = getComputedStyle(event.currentTarget).direction === 'rtl'
  const target = {
    ArrowLeft: rtl ? index + 1 : index - 1,
    ArrowRight: rtl ? index - 1 : index + 1,
    Home: 0,
    End: props.sessions.length - 1,
  }[event.key]
  if (target === undefined) return
  event.preventDefault()
  const count = props.sessions.length
  if (count > 0) selectSession(props.sessions[(target + count) % count], true)
}

async function selectSession(session, focus = false) {
  selectedKey.value = sessionKey(session)
  if (!focus) return
  await nextTick()
  document.getElementById(deviceTabId(activeIndex.value))?.focus({ preventScroll: true })
}

function confirmOpenAll() {
  sessionToOpen.value = activeSession.value
}

function confirmDelete() {
  sessionToDelete.value = activeSession.value
}

async function open(session) {
  try {
    if (await store.dispatch('openSyncServerSession', session)) props.onOpened?.()
  } catch (error) {
    showSyncError(error)
  }
}

/** @param {object} tab one of the slot's `activeTabs` */
function openTab(tab) {
  return open({ ...activeSession.value, tabs: [tab] })
}

async function handleOpenAllPrompt(option) {
  if (isOpeningSession.value) return
  const session = sessionToOpen.value
  if (option !== 'open' || !session) {
    sessionToOpen.value = null
    return
  }

  isOpeningSession.value = true
  try {
    await open(session)
  } finally {
    sessionToOpen.value = null
    isOpeningSession.value = false
  }
}

async function handleDeletePrompt(option) {
  const session = sessionToDelete.value
  sessionToDelete.value = null
  if (option !== 'delete' || !session) return

  try {
    if (await store.dispatch('deleteSyncServerSession', session)) props.onDeleted?.()
  } catch (error) {
    showSyncError(error)
  }
}

function showSyncError(error) {
  showToast({
    message: t('Settings.Sync Settings.Sync failed', { error: error.message }),
    icon: ['fas', 'circle-exclamation'],
  })
}
</script>
