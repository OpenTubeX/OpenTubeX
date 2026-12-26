<template>
  <Teleport :to="modalSheet ?? target">
    <FtBottomSheet
      ref="mobileContextSheetRef"
      :open="!!(mobileContextLink || mobileContextActions)"
      layer-class="mobileLinkActionsBackdrop"
      class="mobileLinkActions"
      :class="{ fullscreenDockTheme: mobileContextDockTheme }"
      role="menu"
      :aria-label="mobileContextMenuTitle"
      :can-dismiss-on-back="canDismissMobileContextMenu"
      :submenu="mobileContextSubmenu"
      @dismiss="closeMobileLinkActions"
      @closed="releaseMobileContextSheet"
      @keydown="handleMobileContextKeydown"
      @keydown.space.stop
    >
      <div class="mobileLinkActionsHeader">
        <button
          v-if="mobileContextMenuStack.length > 1"
          type="button"
          class="mobileLinkActionsBack"
          @click="backMobileContextMenu"
        >
          <FtIcon
            :icon="['fas', 'arrow-left']"
            aria-hidden="true"
          />
          {{ t('Back') }}
        </button>
        <strong
          v-if="mobileContextMenuStack.length === 1"
          dir="auto"
        >{{ mobileContextMenuTitle }}</strong>
      </div>
      <div
        ref="mobileLinkActionsScrollRef"
        v-overlay-scrollbars
        class="mobileLinkActionsScroll"
      >
        <div
          ref="mobileLinkActionsContentRef"
          class="mobileLinkActionsContent"
        >
          <div
            v-if="mobileContextQuickActionGroups.length"
            class="mobileLinkQuickActionGroups"
          >
            <div
              v-for="group in mobileContextQuickActionGroups"
              :key="group.className"
              class="mobileLinkQuickActions"
              :class="group.className"
            >
              <div
                v-for="(row, rowIndex) in group.rows"
                :key="rowIndex"
                class="mobileLinkQuickActionRow"
              >
                <button
                  v-for="action in row"
                  :key="action.label"
                  type="button"
                  :role="action.pressed === undefined ? 'menuitem' : 'menuitemcheckbox'"
                  :aria-label="quickActionAccessibleName(action)"
                  :aria-checked="action.pressed"
                  :data-television-focus="action.televisionFocus || undefined"
                  :disabled="action.enabled === false"
                  @click="runMobileContextAction(action)"
                >
                  <FtIcon
                    class="mobileLinkQuickActionIcon"
                    :icon="action.icon"
                    aria-hidden="true"
                  />
                  <span class="mobileLinkQuickActionLabel">{{ action.shortLabel ?? action.label }}</span>
                </button>
              </div>
            </div>
          </div>
          <template
            v-for="(action, index) in mobileContextMenuRows"
            :key="`${index}:${action.label}`"
          >
            <div
              v-if="action.type === 'separator'"
              class="mobileLinkActionsSeparator"
              role="separator"
            />
            <button
              v-else
              type="button"
              :role="action.checked === undefined ? 'menuitem' : action.type === 'radio' ? 'menuitemradio' : 'menuitemcheckbox'"
              :aria-checked="action.checked"
              :aria-label="action.detail ? `${action.label} ${action.detail}` : action.label"
              :data-label="action.label"
              :disabled="action.enabled === false"
              :aria-haspopup="action.submenu ? 'menu' : undefined"
              :data-television-focus="action.televisionFocus || undefined"
              @click="runMobileContextAction(action)"
            >
              <FtRetryImage
                v-if="typeof action.icon === 'string'"
                :src="action.icon"
                :fallback-icon="action.fallbackIcon ?? ['fas', 'circle']"
                class="mobileLinkActionImage"
                :class="{ roundImageIcon: action.roundIcon }"
                alt=""
                referrerpolicy="no-referrer"
              />
              <FtIcon
                v-else-if="action.icon"
                :icon="action.icon"
                aria-hidden="true"
              />
              <span
                v-else
                aria-hidden="true"
              />
              <span>
                {{ action.label }}
                <span
                  v-if="action.detail"
                  class="mobileLinkActionDetail"
                >{{ action.detail }}</span>
              </span>
              <span
                v-if="action.submenu"
                class="mobileLinkSubmenuArrow"
                aria-hidden="true"
              />
              <!-- For rows whose icon does not already turn into the check mark, such as images. -->
              <FtIcon
                v-else-if="action.checked && action.icon?.[1] !== 'check'"
                class="mobileLinkActionCheck"
                :icon="['fas', 'check']"
                aria-hidden="true"
              />
            </button>
          </template>
          <button
            v-if="mobileContextLink"
            type="button"
            role="menuitem"
            @click="openMobileContextLink(false)"
          >
            <FtIcon
              :icon="['fas', 'link']"
              aria-hidden="true"
            />
            {{ t('Share.Open Link') }}
          </button>
          <button
            v-if="mobileContextLinkCanOpenInTab"
            type="button"
            role="menuitem"
            @click="openMobileContextLink(true)"
          >
            <FtIcon
              :icon="['fas', 'arrow-up-right-from-square']"
              aria-hidden="true"
            />
            {{ t('Context Menu.Open in a New Tab') }}
          </button>
          <button
            v-if="mobileContextLinkCopyUrl"
            type="button"
            role="menuitem"
            @click="copyMobileContextLink"
          >
            <FtIcon
              :icon="['fas', 'copy']"
              aria-hidden="true"
            />
            {{ t('Share.Copy Link') }}
          </button>
          <button
            v-if="canShare && mobileContextLinkCopyUrl"
            type="button"
            role="menuitem"
            @click="shareMobileContextLink"
          >
            <FtIcon
              :icon="['fas', 'share-nodes']"
              aria-hidden="true"
            />
            {{ t('Share.Share Link') }}
          </button>
        </div>
      </div>
    </FtBottomSheet>
  </Teleport>
</template>

<script setup>
/**
 * The bottom sheet that the mobile apps and phone layouts use for context
 * menus and held links. App.vue opens it through the exposed methods, and opens
 * the links it picks like clicked links.
 *
 * FtContextMenu picks its header actions differently, taking only the tab
 * actions or exactly four video actions, so the two derive them separately.
 */
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, unref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'

import FtBottomSheet from '../FtBottomSheet/FtBottomSheet.vue'
import FtRetryImage from '../FtRetryImage.vue'
import store from '../../store/index'
import { lockBodyScroll, unlockBodyScroll } from '../FtPrompt/scrollLock'
import { isInFullscreenDock } from '../../helpers/fullscreenLayer'
import { getLinkTabTitle } from '../../helpers/linkTabDetails'
import { collapseSeparators } from '../../helpers/menuSeparators'
import { lightHaptic } from '../../helpers/mobileHaptics'
import { getModalSheet, leaveModalSheet } from '../../helpers/modalSheet'
import { resolveMobileContextLinkCopyUrl } from '../../helpers/mobileLinkActions'
import { restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { useScrollClamp } from '../../composables/useScrollClamp'
import { copyToClipboard } from '../../helpers/utils'
import { share } from '../../platform/share'

defineProps({
  /** The fullscreen element while there is one, so the sheet shows above it */
  target: {
    type: Object,
    required: true
  }
})

const emit = defineEmits(['open-link'])

const { locale, t } = useI18n()
const route = useRoute()
const television = computed(() => store.getters.getTelevision)

const canShare = share.isSupported
const mobileContextLink = ref(null)
const mobileContextLinkPlatformChannel = shallowRef(null)
const mobileContextActions = shallowRef(null)
/**
 * The modal sheet that holds the menu's link and shows the menu inside it.
 * @type {import('vue').ShallowRef<HTMLDialogElement | null>}
 */
const modalSheet = shallowRef(null)
watch(modalSheet, (sheet, _previous, onCleanup) => {
  if (!sheet) return
  // It can close below the menu, such as when the window leaves the phone layout.
  const showOnPage = () => { modalSheet.value = null }
  sheet.addEventListener('close', showOnPage)
  onCleanup(() => sheet.removeEventListener('close', showOnPage))
})
const mobileContextMenuPath = ref([])
const mobileContextMenuStack = computed(() => {
  const stack = [{ label: mobileContextLinkLabel.value, items: unref(mobileContextActions.value?.actions) ?? [] }]
  for (const label of mobileContextMenuPath.value) {
    const action = stack.at(-1).items.find(item => item.label === label)
    if (!action?.submenu) break
    stack.push({ label: action.label, items: action.submenu })
  }
  return stack
})
const mobileContextMenuItems = computed(() => mobileContextMenuStack.value.at(-1).items)
const mobileContextQuickActions = computed(() => mobileContextMenuItems.value.filter(action => action.quickAction))
const mobileContextThumbnailActions = computed(() => mobileContextMenuStack.value.length === 1
  ? unref(mobileContextActions.value?.thumbnailActions) ?? []
  : [])
// The accessible name keeps the full action and must contain the visible label so voice control can target it.
function quickActionAccessibleName(action) {
  return !action.shortLabel || action.label.toLocaleLowerCase().includes(action.shortLabel.toLocaleLowerCase())
    ? action.label
    : `${action.shortLabel}, ${action.label}`
}
const MOBILE_QUICK_ACTION_COLUMNS = 4
function balanceQuickActionRows(actions) {
  const columns = Math.ceil(actions.length / Math.ceil(actions.length / MOBILE_QUICK_ACTION_COLUMNS))
  return Array.from({ length: Math.ceil(actions.length / columns) }, (_, row) => actions.slice(row * columns, (row + 1) * columns))
}
const mobileContextQuickActionGroups = computed(() => [
  { className: 'mobileLinkShortcutRow', actions: mobileContextQuickActions.value },
  { className: 'mobileThumbnailActionRow', actions: mobileContextThumbnailActions.value }
].filter(group => group.actions.length).map(group => ({ className: group.className, rows: balanceQuickActionRows(group.actions) })))
const mobileContextMenuRows = computed(() => {
  const rows = mobileContextMenuItems.value.filter(action => !action.quickAction)
  return collapseSeparators(rows)
})
const mobileContextMenuTitle = computed(() => mobileContextMenuStack.value.at(-1).label)
// The button that opened the sheet gets focus back when it closes.
let mobileContextTrigger = null
// Sheets opened from a fullscreen dock take its dark glass, see themes.css.
const mobileContextDockTheme = ref(false)
/** @type {HTMLElement | null} */
let mobileContextReturnFocus = null
/** @type {HTMLElement | null} */
let mobileContextReturnFocusContainer = null
/**
 * Menu buttons bind `aria-expanded` to their own popover, which the sheet
 * replaces, so report the sheet's state on them while it is open.
 * @param {HTMLElement | null} trigger
 * @param {boolean} expanded
 */
function setMobileContextTriggerExpanded(trigger, expanded) {
  if (trigger?.matches('[aria-expanded], [aria-haspopup]')) trigger.setAttribute('aria-expanded', String(expanded))
}
/** Counts link menu requests, so one that loaded after another menu opened is dropped */
let mobileLinkContextRequest = 0
async function openMobileContextActions(menu) {
  // A link menu still loading would replace this one.
  mobileLinkContextRequest++
  if (!mobileContextActions.value) {
    mobileContextDockTheme.value = isInFullscreenDock(menu.source ?? menu.trigger ?? document.activeElement)
    mobileContextTrigger = menu.trigger ?? null
    setMobileContextTriggerExpanded(mobileContextTrigger, true)
    rememberMobileContextFocus()
  }
  mobileContextMenuPath.value = []
  mobileContextLink.value = null
  mobileContextLinkPlatformChannel.value = null
  mobileContextActions.value = menu
  await nextTick()
  focusMobileLinkActions()
}

/**
 * A menu opened from a control's context menu, such as by a keyboard or a TV
 * remote, returns the focus to that control when it closes. When that went away
 * while the menu was open, its container takes focus, so a dropdown that held
 * it still closes when focus leaves it.
 */
function rememberMobileContextFocus() {
  const focused = document.activeElement
  if (mobileContextTrigger === null && focused instanceof HTMLElement && focused !== document.body &&
    !mobileLinkActionsRef.value?.contains(focused)) {
    mobileContextReturnFocus = focused
    mobileContextReturnFocusContainer = focused.parentElement?.closest('[tabindex]') ?? null
  }
}

/**
 * A TV remote starts on the action marked `televisionFocus`, else on the
 * first one, as it has no other way to point at one.
 */
function focusMobileLinkActions() {
  const sheet = mobileLinkActionsRef.value
  const target = (television.value && (sheet?.querySelector('button[data-television-focus]:enabled') ??
    sheet?.querySelector('button:enabled:not(.bottomSheetHandle)'))) || sheet
  target?.focus({ preventScroll: true })
}
const mobileLinkActionsPromptId = useId()
const mobileContextSheetRef = useTemplateRef('mobileContextSheetRef')
const mobileLinkActionsRef = computed(() => mobileContextSheetRef.value?.sheet ?? null)
const canDismissMobileContextMenu = () => mobileContextMenuStack.value.length === 1
const mobileContextSubmenu = { getElement: () => mobileLinkActionsScrollRef.value, back: backMobileContextMenu }
const mobileLinkActionsScrollRef = useTemplateRef('mobileLinkActionsScrollRef')
const mobileLinkActionsContentRef = useTemplateRef('mobileLinkActionsContentRef')
useScrollClamp(mobileLinkActionsScrollRef, mobileLinkActionsContentRef)
watch([mobileContextLink, mobileContextActions, mobileContextMenuPath], async () => {
  await nextTick()
  if (mobileLinkActionsScrollRef.value) restoreOverlayScrollTop(mobileLinkActionsScrollRef.value, 0)
})
let mobileLinkActionsLocked = false
const mobileContextLinkLabel = computed(() => {
  if (mobileContextActions.value) return mobileContextActions.value.title
  const link = mobileContextLink.value
  if (!link) return ''

  const itemTitle = link.closest('.ft-list-item')?.querySelector('.h3Title, .playlistTitle')?.textContent
  return link.dataset.tabTitle?.trim() ||
    link.dataset.menuTitle?.trim() ||
    link.getAttribute('aria-label')?.trim() ||
    link.textContent?.trim() ||
    itemTitle?.trim() ||
    link.href
})
watch(() => mobileContextMenuStack.value.length, (depth) => {
  if (mobileContextMenuPath.value.length >= depth) {
    mobileContextMenuPath.value = mobileContextMenuPath.value.slice(0, depth - 1)
  }
})
const mobileContextLinkCanOpenInTab = computed(() => {
  if (!store.getters.getTabsEnabled) return false
  const href = mobileContextLink.value?.href ?? ''
  return href.startsWith(`${window.location.href.split('#')[0]}#`) ||
    /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\//.test(href) ||
    mobileContextLinkPlatformChannel.value !== null
})
const mobileContextLinkCopyUrl = computed(() => {
  const href = mobileContextLink.value?.href
  return href
    ? resolveMobileContextLinkCopyUrl(href, window.location.href.split('#')[0])
    : null
})
/**
 * A hold opens the sheet under the finger, and the platform's own hold then
 * selects text there: an action label, or text of the inert page behind it.
 * @param {Event} event
 */
function preventMobileContextSelection(event) {
  event.preventDefault()
}
const mobileContextMenuOpen = computed(() => mobileContextLink.value !== null || mobileContextActions.value !== null)
watch(mobileContextMenuOpen, (isOpen) => {
  if (isOpen && !mobileLinkActionsLocked) {
    lockBodyScroll()
    store.commit('addOpenPrompt', mobileLinkActionsPromptId)
    document.addEventListener('selectstart', preventMobileContextSelection, true)
    mobileLinkActionsLocked = true
  }
})
function releaseMobileContextSheet() {
  if (mobileContextLink.value || mobileContextActions.value || !mobileLinkActionsLocked) return
  modalSheet.value = null
  store.commit('removeOpenPrompt', mobileLinkActionsPromptId)
  unlockBodyScroll()
  document.removeEventListener('selectstart', preventMobileContextSelection, true)
  mobileLinkActionsLocked = false
  const trigger = mobileContextReturnFocus
  const container = mobileContextReturnFocusContainer
  mobileContextReturnFocus = null
  mobileContextReturnFocusContainer = null
  // The app stays inert until the prompt is removed. Skip it when an action already moved focus, like into a dialog.
  nextTick(() => {
    if (document.activeElement && document.activeElement !== document.body) return
    const target = trigger && isWithinReach(trigger) ? trigger : container
    target?.focus({ preventScroll: true })
  })
}

/**
 * Entries that are going away stay connected but inert while they animate. A
 * modal sheet is usable even when the page around it is inert.
 * @param {HTMLElement} element
 */
function isWithinReach(element) {
  return element.isConnected && !element.closest('[inert], dialog:modal')?.inert
}

onBeforeUnmount(() => {
  if (mobileLinkActionsLocked) {
    store.commit('removeOpenPrompt', mobileLinkActionsPromptId)
    unlockBodyScroll()
    document.removeEventListener('selectstart', preventMobileContextSelection, true)
    mobileLinkActionsLocked = false
  }
})

/**
 * Opens the menu of a long-pressed link, see `handleMobileLinkContextMenu` in App.vue.
 * @param {HTMLAnchorElement} link
 */
async function openMobileLinkContextMenu(link) {
  const request = ++mobileLinkContextRequest
  const [
    { getAppLinkUrl, getVideoLinkDetails, getVideoLinkMenuItems },
    { getChannelLinkDetails, getChannelLinkMenuItems },
    { findEnabledPlatformChannel }
  ] = await Promise.all([
    import('../../helpers/youtube-link-context-menu'),
    import('../../helpers/channel-context-menu'),
    import('../../helpers/enabledPlatforms')
  ])
  // Navigating, closing, or another menu request while they loaded ends this one, and so does the link going away.
  if (request !== mobileLinkContextRequest || !isWithinReach(link)) return
  modalSheet.value = getModalSheet(link)
  const video = getVideoLinkDetails(link)
  if (video) {
    // The video's commands include opening, copying and sharing its link
    openMobileContextActions({
      title: video.title || link.dataset.menuTitle?.trim() || link.textContent?.trim() || link.href,
      actions: getVideoLinkMenuItems(video, { t, locale }),
      source: link
    })
    lightHaptic()
    return
  }

  if (!mobileContextActions.value && !mobileContextLink.value) {
    mobileContextDockTheme.value = isInFullscreenDock(link)
    rememberMobileContextFocus()
  }
  const channel = getChannelLinkDetails(link, getAppLinkUrl(link.href))
  mobileContextActions.value = channel
    // The sheet copies the address of links to other sites itself
    ? { title: channel.name, actions: getChannelLinkMenuItems(channel, t, { copyLink: !channel.url }) }
    : null
  mobileContextLink.value = link
  mobileContextLinkPlatformChannel.value = findEnabledPlatformChannel(link.href, { anyHost: false })
  await nextTick()
  focusMobileLinkActions()
}

/**
 * Closes the menu when its owner, such as a card that is going away, asks.
 * @param {unknown} actions
 */
function closeOwnedMobileContextMenu(actions) {
  if (mobileContextActions.value?.actions === actions) closeMobileLinkActions()
}

watch(() => route.fullPath, closeMobileLinkActions)

/** Closes the menu for the command picked in it, with the modal sheet it opened from. */
async function finishMobileContextMenu() {
  if (modalSheet.value) {
    leaveModalSheet(modalSheet.value)
    modalSheet.value = null
    // The menu slides out over the page instead of vanishing with the sheet.
    await nextTick()
  }
  closeMobileLinkActions()
}

function closeMobileLinkActions() {
  mobileLinkContextRequest++
  setMobileContextTriggerExpanded(mobileContextTrigger, false)
  mobileContextReturnFocus = mobileContextTrigger ?? mobileContextReturnFocus
  mobileContextTrigger = null
  mobileContextMenuPath.value = []
  mobileContextLink.value = null
  mobileContextLinkPlatformChannel.value = null
  mobileContextActions.value = null
}

/**
 * Up and Down move through the sheet's items, Left and Right through a quick
 * action row, and the inline-end arrow opens a submenu that the other leaves.
 * @param {KeyboardEvent} event
 */
function handleMobileContextKeydown(event) {
  if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const sheet = mobileLinkActionsRef.value
  if (!sheet) return
  event.preventDefault()
  // Like Tab, so a sheet opened by touch shows where focus moves.
  store.dispatch('showOutlines')
  const focused = document.activeElement instanceof HTMLElement && sheet.contains(document.activeElement)
    ? document.activeElement
    : null
  const rtl = document.body.dir === 'rtl'
  const forward = event.key === (rtl ? 'ArrowLeft' : 'ArrowRight')
  const backward = event.key === (rtl ? 'ArrowRight' : 'ArrowLeft')
  const row = focused?.closest('.mobileLinkQuickActionRow')
  if ((forward || backward) && !row) {
    if (forward && focused?.getAttribute('aria-haspopup') === 'menu') {
      const action = mobileContextMenuRows.value.find(item => item.label === focused.dataset.label)
      if (action) runMobileContextAction(action, { focusFirstItem: true })
    } else if (backward && mobileContextMenuStack.value.length > 1) {
      backMobileContextMenu()
    }
    return
  }
  const buttons = [...((forward || backward) ? row : sheet).querySelectorAll('button:enabled:not(.bottomSheetHandle)')]
  const index = focused ? buttons.indexOf(focused) : -1
  const step = event.key === 'ArrowUp' || backward ? -1 : 1
  const nextIndex = event.key === 'Home'
    ? 0
    : event.key === 'End'
      ? buttons.length - 1
      : index < 0 ? (step > 0 ? 0 : buttons.length - 1) : (index + step + buttons.length) % buttons.length
  buttons[nextIndex]?.focus()
}

async function backMobileContextMenu() {
  if (mobileContextMenuStack.value.length === 1) {
    closeMobileLinkActions()
    return
  }
  const triggerLabel = mobileContextMenuStack.value.at(-1).label
  mobileContextMenuPath.value = mobileContextMenuPath.value.slice(0, mobileContextMenuStack.value.length - 2)
  await nextTick()
  mobileLinkActionsRef.value?.querySelector(`[role="menuitem"][data-label="${CSS.escape(triggerLabel)}"]:not(:disabled)`)?.focus({ preventScroll: true })
}

async function runMobileContextAction(action, { focusFirstItem = false } = {}) {
  if (action.enabled === false) return
  if (action.submenu) {
    mobileContextMenuPath.value = [...mobileContextMenuStack.value.slice(1).map(level => level.label), action.label]
    await nextTick()
    const sheet = mobileLinkActionsRef.value
    const target = (focusFirstItem && sheet?.querySelector('.mobileLinkActionsContent button:enabled')) ||
      sheet?.querySelector('.mobileLinkActionsBack')
    target?.focus({ preventScroll: true })
    return
  }
  await finishMobileContextMenu()
  return action.run()
}

async function copyMobileContextLink() {
  const url = mobileContextLinkCopyUrl.value
  if (!url) return

  await finishMobileContextMenu()
  await copyToClipboard(url)
}

async function shareMobileContextLink() {
  const url = mobileContextLinkCopyUrl.value
  if (!url) return

  await finishMobileContextMenu()
  await share.shareLink(url)
}

/** @param {boolean} newTab */
async function openMobileContextLink(newTab) {
  const link = mobileContextLink.value
  if (!link) return

  // The channel name the sheet found for a link that doesn't name its page
  const channelName = mobileContextActions.value?.title
  const title = getLinkTabTitle(link) ?? channelName ?? undefined
  await finishMobileContextMenu()
  emit('open-link', { link, title, newTab })
}

defineExpose({
  isOpen: mobileContextMenuOpen,
  sheet: mobileLinkActionsRef,
  openActions: openMobileContextActions,
  openLinkMenu: openMobileLinkContextMenu,
  closeOwned: closeOwnedMobileContextMenu,
  close: closeMobileLinkActions,
  back: backMobileContextMenu
})
</script>

<style scoped src="./FtMobileContextMenu.css" />
