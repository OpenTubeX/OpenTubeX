<template>
  <Teleport
    :to="modalSheet ?? fullscreenTarget ?? 'body'"
    :disabled="(modalSheet ?? fullscreenTarget) === null"
  >
    <Transition
      name="context-menu"
      @leave="waitForFadeOut"
    >
      <div
        v-if="isOpen"
        ref="menuRef"
        class="contextMenu"
        :class="{ submenusOpenStart, compactTabMenu: tabColorMenu != null, videoMenu: localItems != null, touchFriendly, fullscreenDockTheme }"
        :style="menuStyle"
        role="menu"
        :aria-label="t('Context Menu.Context Menu')"
        tabindex="-1"
        @contextmenu.prevent
        @pointerdown.stop
        @pointerover="rememberPointerType"
      >
        <div
          v-if="tabColorMenu || videoQuickActions.length"
          class="tabMenuHeader"
          role="none"
        >
          <div
            class="tabQuickActions"
            role="group"
            :aria-label="t('Context Menu.Context Menu')"
          >
            <button
              v-for="item in quickActions"
              :key="item.actionId ?? item.label"
              class="menuItem iconButton"
              type="button"
              role="menuitem"
              :aria-label="localizedLabel(item)"
              :title="localizedLabel(item)"
              :disabled="!item.enabled"
              @pointerdown.prevent
              @click="execute(item)"
            >
              <FtContextMenuItemIcon
                :item="item"
                :icon="getItemIcon(item)"
              />
            </button>
          </div>
          <div
            v-if="tabColorMenu"
            class="tabColorPalette"
            role="group"
            :aria-label="localizedLabel(tabColorMenu)"
          >
            <button
              v-for="item in tabColorMenu.submenu"
              :key="item.actionId"
              class="menuItem iconButton colorButton"
              type="button"
              role="menuitemradio"
              :aria-label="localizedLabel(item)"
              :title="localizedLabel(item)"
              :aria-checked="item.checked"
              :disabled="!item.enabled"
              @pointerdown.prevent
              @click="execute(item)"
            >
              <FtContextMenuItemIcon
                :item="item.label === 'Default' ? item : { ...item, groupColor: item.label.toLowerCase() }"
                :icon="getItemIcon(item)"
                :icon-class="getItemIconClass(item)"
              />
            </button>
          </div>
        </div>
        <div
          v-overlay-scrollbars
          class="menuScroll"
          role="none"
          @scroll="positionOpenSubmenu"
        >
          <div
            class="menuContent"
            role="none"
          >
            <template
              v-for="(item, index) in menuRows"
              :key="item.actionId ?? `renderer-item-${index}`"
            >
              <div
                v-if="item.type === 'separator'"
                class="separator"
                role="separator"
              />
              <div
                v-else-if="item.submenu"
                class="submenuContainer"
                :data-row-index="index"
                @pointerenter="positionSubmenu"
                @focusin="positionSubmenu"
              >
                <button
                  class="menuItem"
                  type="button"
                  role="menuitem"
                  :disabled="!item.enabled"
                  aria-haspopup="menu"
                  @click="openSubmenuOrRun(item, $event)"
                  @pointerdown.prevent
                >
                  <FtContextMenuItemIcon
                    :item="item"
                    :icon="getItemIcon(item)"
                    :icon-class="getItemIconClass(item)"
                  />
                  <span>{{ localizedLabel(item) }}</span>
                  <span
                    class="submenuArrow"
                    aria-hidden="true"
                  />
                </button>
                <div
                  class="submenu"
                  role="menu"
                >
                  <!-- Presentational scrollport: keeps the hover bridge on .submenu
                   from becoming scrollable overflow -->
                  <div
                    v-overlay-scrollbars
                    class="submenuScroll"
                    role="none"
                  >
                    <div
                      class="menuContent"
                      role="none"
                    >
                      <template
                        v-for="(child, childIndex) in getSubmenuRows(item, index)"
                        :key="child.actionId ?? `separator-${childIndex}`"
                      >
                        <div
                          v-if="child.type === 'separator'"
                          class="separator"
                          role="separator"
                        />
                        <button
                          v-else
                          class="menuItem"
                          type="button"
                          :role="menuItemRole(child)"
                          :aria-checked="isCheckable(child) ? child.checked : undefined"
                          :disabled="!child.enabled"
                          :data-near-anchor="child.nearAnchor ? '' : undefined"
                          @pointerdown.prevent
                          @click="execute(child)"
                        >
                          <FtContextMenuItemIcon
                            :item="child"
                            :icon="getItemIcon(child, item.label)"
                            :icon-class="getItemIconClass(child)"
                          />
                          <span>{{ localizedLabel(child) }}</span>
                        </button>
                      </template>
                    </div>
                  </div>
                </div>
              </div>
              <button
                v-else
                class="menuItem"
                type="button"
                :role="menuItemRole(item)"
                :aria-checked="isCheckable(item) ? item.checked : undefined"
                :disabled="!item.enabled"
                :data-near-anchor="item.nearAnchor ? '' : undefined"
                @pointerdown.prevent
                @click="execute(item)"
              >
                <FtContextMenuItemIcon
                  :item="item"
                  :icon="getItemIcon(item)"
                  :icon-class="getItemIconClass(item)"
                />
                <span>
                  {{ localizedLabel(item) }}
                  <span
                    v-if="item.detail"
                    class="menuItemDetail"
                  >{{ item.detail }}</span>
                </span>
              </button>
            </template>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'

import store from '../../store/index'
import { setMenuButtonExpanded } from '../../helpers/buttonMenu'
import { getChannelLinkDetails, getChannelLinkMenuItems } from '../../helpers/channel-context-menu'
import { clampOverlayScrollTop, restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { freezeFollowingPosition, getFollowingPosition, getTopChromeBottom } from '../../helpers/anchoredPosition'
import { placePopup, trackPopupPlacement } from '../../helpers/popupPlacement'
import { isRendered } from '../../helpers/rendered'
import FtContextMenuItemIcon from './FtContextMenuItemIcon.vue'
import { getTabDeviceMenuItem } from '../../helpers/tab-device-menu'
import { collapseSeparators } from '../../helpers/menuSeparators'
import { getFullscreenLayer, isInFullscreenDock, onFullscreenLayerChange } from '../../helpers/fullscreenLayer'
import { keepsBrowserContextMenu } from '../../helpers/browserContextMenu'
import { getModalSheet, leaveModalSheet } from '../../helpers/modalSheet'
import { getWebContextMenuItems } from '../../helpers/webContextMenu'
import { getAppLinkUrl, getVideoLinkDetails, getVideoLinkMenuItems } from '../../helpers/youtube-link-context-menu'
import { resolveSearchEngineFavicon } from '../../helpers/searchEngineFavicon'
import { morphIntoNewTab } from '../../helpers/viewTransitions'
import { rememberOpenedTabAvatar } from '../../tabs/openedTabAvatars'
import { getLinkTabAvatar, getLinkTabTitle } from '../../helpers/linkTabDetails'

const { t, locale } = useI18n()
const route = useRoute()
const menuRef = useTemplateRef('menuRef')
const fullscreenTarget = ref(null)
/** @type {import('vue').ShallowRef<HTMLDialogElement | null>} */
const modalSheet = shallowRef(null)
/** Whether the menu's commands are those of a link, which act outside the modal sheet that holds it */
let menuOfLink = false
let removeFullscreenListener = null
const isOpen = ref(false)
const items = ref([])
const localItems = shallowRef(null)
/** The link of the open native menu, which morphs into the tabs it opens. */
let contextLink = null
const NEW_TAB_LABEL_KEYS = new Set(['Context Menu.Open in a New Tab', 'Context Menu.Open in an Incognito Tab'])
const touchFriendly = ref(false)
// Menus opened from a fullscreen dock take its dark glass, see themes.css.
const fullscreenDockTheme = ref(false)
const sessionId = ref(null)
const position = ref({ x: 0, y: 0 })
const TRIGGER_ANCHOR = '--context-menu-trigger'
/** Keeps the menu at the button that opened it, instead of at `position` */
const followingStyle = shallowRef(null)
// The pointer position or button edge the menu opened at, which its open animation expands from
const anchor = ref({ x: 0, y: 0 })
const anchorBottom = ref(false)
const submenuAnchorBottom = ref(new Set())
const submenusOpenStart = ref(false)
const verticalTabLayout = ref(false)
let openRequest = 0
// Caps the menu's height while a hovered fly-out is expanded inline, see the resize observer
const hoverMaxHeight = ref(null)
let hoverPointerType = null
let scrollResizeObserver = null
/** @type {(() => void) | null} */
let stopFollowingTrigger = null
/** @type {HTMLElement | null} */
let openTrigger = null
/**
 * The button whose press just closed its menu, so that its click doesn't open it again
 * @type {HTMLElement | null}
 */
let dismissedTrigger = null
/** Whether a pointer press came after the last key press */
let pointerPressedLast = false
let placementRequest = 0
/** Where the menu was last placed, as `position` stays while CSS moves it with its button */
let lastPosition = { x: 0, y: 0 }
let previousFocus = null
/** @type {HTMLElement | null} */
let previousFocusContainer = null

/**
 * Returns focus to where the menu took it from. When that element went away while
 * the menu was open, its container takes focus, so a dropdown that held it
 * still closes when focus leaves it.
 */
function restoreFocus() {
  const target = previousFocus?.isConnected ? previousFocus : previousFocusContainer
  if (target?.isConnected) target.focus({ preventScroll: true })
}

const menuStyle = computed(() => ({
  left: `${position.value.x}px`,
  top: `${position.value.y}px`,
  ...followingStyle.value,
  '--menu-origin': `${anchor.value.x - position.value.x}px ${anchor.value.y - position.value.y}px`,
  ...(hoverMaxHeight.value === null ? {} : { maxBlockSize: `${hoverMaxHeight.value}px` })
}))

/**
 * Entries with a refreshing label follow the refresh state while the menu is
 * open, as the refresh can end (or be started elsewhere) in the meantime.
 */
const displayedItems = computed(() => {
  if (localItems.value) {
    return items.value.length > 0
      ? [...localItems.value.value, { type: 'separator' }, ...items.value]
      : localItems.value.value
  }
  if (!store.getters.getSubscriptionFeedRefreshInProgress) {
    return items.value
  }

  return items.value.map(item => item.refreshingLabel
    ? {
        ...item,
        label: item.refreshingLabel,
        labelKey: item.refreshingLabelKey,
        labelParameters: item.refreshingLabelParameters
      }
    : item)
})

// Keep action payloads intact when moving frequent commands into the header.
const tabColorMenu = computed(() => displayedItems.value.find(item => item.labelKey === 'Context Menu.Tab Color'))
const quickActionKeys = [
  ['Reload Tab', 'Reload Tabs'],
  ['Duplicate Tab', 'Duplicate Multiple Tabs'],
  ['Pin Tab', 'Pin Tabs', 'Unpin Tab', 'Unpin Tabs'],
  ['Close Tab', 'Close Multiple Tabs']
].map(keys => keys.map(key => key === 'Close Tab' ? key : `Context Menu.${key}`))
const tabQuickActions = computed(() => tabColorMenu.value
  ? quickActionKeys.map(keys => displayedItems.value.find(item => keys.includes(item.labelKey))).filter(Boolean)
  : [])
// The icon-only header has four columns; fewer actions would leave it half empty, so they stay regular rows.
const videoQuickActions = computed(() => {
  const actions = localItems.value ? displayedItems.value.filter(item => item.quickAction) : []
  return actions.length === 4 ? actions : []
})
const quickActions = computed(() => tabColorMenu.value ? tabQuickActions.value : videoQuickActions.value)
/**
 * Moves items marked `nearAnchor` to the bottom when the menu opens above its
 * trigger, keeping them closest to the pointer.
 * @param {object[]} rows
 * @param {boolean} nearBottom
 */
function orderNearAnchorRows(rows, nearBottom) {
  if (!nearBottom) return collapseSeparators(rows)
  const pinned = rows.filter(row => row.nearAnchor)
  if (pinned.length === 0) return collapseSeparators(rows)
  const rest = rows.filter(row => !row.nearAnchor)
  return collapseSeparators([...rest, { type: 'separator' }, ...pinned])
}

const menuRows = computed(() => {
  const rows = displayedItems.value.filter(item => item !== tabColorMenu.value && !quickActions.value.includes(item))
  return orderNearAnchorRows(rows, anchorBottom.value)
})

function getSubmenuRows(item, index) {
  return orderNearAnchorRows(item.submenu, submenuAnchorBottom.value.has(index))
}

/** @param {EventTarget | null | undefined} target what the menu is for */
function updateModalSheet(target) {
  const element = target instanceof Element ? target : null
  modalSheet.value = getModalSheet(element)
  menuOfLink = element?.closest('a[href]') != null
}

function updateFullscreenTarget() {
  fullscreenTarget.value = getFullscreenLayer()
}

const itemIcons = {
  'Cancel Refresh': ['fas', 'xmark'],
  'Close Tab': ['fas', 'xmark'],
  'Close Tabs': ['fas', 'rectangle-xmark'],
  'Collapse Group': ['fas', 'compress'],
  'Copy Image': ['fas', 'images'],
  'Copy Image Address': ['fas', 'link'],
  'Copy Invidious Link': ['fas', 'link'],
  'Copy Link': ['fas', 'link'],
  'Copy Links': ['fas', 'link'],
  'Copy YouTube Link': ['fab', 'youtube'],
  'Copy YouTube Links': ['fab', 'youtube'],
  Copy: ['fas', 'copy'],
  Cut: ['fas', 'scissors'],
  'Duplicate Tab': ['fas', 'clone'],
  'Expand Group': ['fas', 'expand'],
  'Load Tab': ['fas', 'download'],
  'Load Tabs': ['fas', 'download'],
  'Manage Tab Groups…': ['fas', 'pen-to-square'],
  'Mark All as Seen': ['fas', 'check'],
  'Move Tab': ['fas', 'right-left'],
  'Move Tab to Group': ['fas', 'layer-group'],
  'Move Tab to Window': ['fas', 'display'],
  'Move Tabs': ['fas', 'right-left'],
  'Move Tabs to Group': ['fas', 'layer-group'],
  'Move Tabs to Window': ['fas', 'display'],
  'New Group': ['fas', 'plus'],
  'New Incognito Tab': ['fas', 'user-secret'],
  'New Tab': ['fas', 'plus'],
  'New Window': ['fas', 'clone'],
  'Open in a New Tab': ['fas', 'arrow-up-right-from-square'],
  'Open in a New Window': ['fas', 'up-right-from-square'],
  'Open in an Incognito Tab': ['fas', 'user-secret'],
  'Other Tabs': ['fas', 'circle-xmark'],
  Paste: ['fas', 'paste'],
  'Pin Tab': ['fas', 'thumbtack'],
  'Pin Tabs': ['fas', 'thumbtack'],
  'Reload All Feeds': ['fas', 'arrows-rotate'],
  'Reload Live': ['fas', 'arrows-rotate'],
  'Reload Platforms': ['fas', 'arrows-rotate'],
  'Reload Posts': ['fas', 'arrows-rotate'],
  'Reload RSS Feeds': ['fas', 'arrows-rotate'],
  'Reload Shorts': ['fas', 'arrows-rotate'],
  'Reload Tab': ['fas', 'arrows-rotate'],
  'Reload Tabs': ['fas', 'arrows-rotate'],
  'Reload Videos': ['fas', 'arrows-rotate'],
  'Reopen Closed Tab': ['fas', 'clock-rotate-left'],
  'Save Image As…': ['fas', 'file-image'],
  'Select All': ['fas', 'check'],
  'Tab Color': ['fas', 'palette'],
  'To the Bottom': ['fas', 'arrow-down'],
  'To the Left': ['fas', 'arrow-left'],
  'To the Right': ['fas', 'arrow-right'],
  'To the Top': ['fas', 'arrow-up'],
  'Unload Tab': ['fas', 'right-from-bracket'],
  Ungroup: ['fas', 'link-slash'],
  'Unload Tabs': ['fas', 'right-from-bracket'],
  'Unpin Tab': ['fas', 'thumbtack-slash'],
  'Unpin Tabs': ['fas', 'thumbtack-slash']
}

const colorLabels = new Set(['Default', 'Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple', 'Pink'])

/** @param {{ type?: string }} item */
function isCheckable(item) {
  return item.type === 'radio' || item.type === 'checkbox'
}

/** @param {{ type?: string }} item */
function menuItemRole(item) {
  if (item.type === 'radio') return 'menuitemradio'
  return item.type === 'checkbox' ? 'menuitemcheckbox' : 'menuitem'
}

function getItemIcon(item, parentLabel = '') {
  // Arrays are registry icons; other objects are custom icons such as quick bookmark emoji.
  if (item.icon != null && typeof item.icon === 'object') return item.icon
  // Shown when an image icon fails to load.
  if (item.fallbackIcon) return item.fallbackIcon
  // Search engines until the main process resolves their icon
  if (item.faviconSource) return ['fas', 'magnifying-glass']
  if (colorLabels.has(item.label)) return ['fas', 'circle']
  if (item.label === 'To Beginning') return ['fas', verticalTabLayout.value ? 'arrow-up' : 'arrow-left']
  if (item.label === 'To End') return ['fas', verticalTabLayout.value ? 'arrow-down' : 'arrow-right']
  if (/^Close \d+ Tabs$/.test(item.label)) return ['fas', 'rectangle-xmark']
  if (/^Duplicate \d+ Tabs$/.test(item.label)) return ['fas', 'clone']
  if (/^Search /.test(item.label)) return ['fas', 'magnifying-glass']
  if (/is too long for search/.test(item.label)) return ['fas', 'circle-exclamation']
  // The other windows are labeled with their titles
  if ((parentLabel === 'Move Tab to Window' || parentLabel === 'Move Tabs to Window') && item.labelKey == null) return ['fas', 'display']
  if ((parentLabel === 'Move Tab to Group' || parentLabel === 'Move Tabs to Group') && item.label === 'Ungrouped') return ['fas', 'link-slash']
  return itemIcons[item.label] ?? ['fas', 'circle']
}

function getItemIconClass(item) {
  if (item.label === 'Move Tab to Group' || item.label === 'Move Tabs to Group') {
    return 'groupMenuIcon'
  }
  return colorLabels.has(item.label)
    ? ['colorIcon', `color-${item.label.toLowerCase()}`]
    : undefined
}

function resolveItemFavicons(menuItems) {
  for (const item of menuItems) {
    if (typeof item.faviconSource === 'string') {
      const source = item.faviconSource
      resolveSearchEngineFavicon(source).then(icon => {
        if (item.faviconSource === source && icon) item.icon = icon
      }).catch(() => {})
    }
    if (Array.isArray(item.submenu)) resolveItemFavicons(item.submenu)
  }
}

function getSelectionText(target) {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    const start = target.selectionStart ?? 0
    const end = target.selectionEnd ?? start
    return target.value.slice(start, end)
  }

  // A right-click on nonselectable content, or on the custom title bar's drag
  // region, keeps a selection elsewhere on the page, which isn't the target
  const selection = window.getSelection()
  return target && selection?.containsNode(target, true) ? selection.toString() : ''
}

function getContextParameters(event) {
  const target = event.target instanceof Element ? event.target : null
  const editable = target?.closest('input, textarea, [contenteditable="true"]')
  const link = target?.closest('a[href]')
  const media = target?.closest('img, video')
  // Like browsers, never copy or search a password
  const selectionText = editable instanceof HTMLInputElement && editable.type === 'password' ? '' : getSelectionText(editable ?? target)
  const isEditable = editable != null && !editable.matches(':disabled, [readonly]')

  return {
    x: event.clientX,
    y: event.clientY,
    pageURL: window.location.href,
    // YouTube links that the app opens itself get the commands of links within the app
    linkURL: link ? getAppLinkUrl(link.href) : '',
    linkText: link?.textContent?.trim() ?? '',
    // The title of the page the link opens, for the tabs and windows the menu opens
    linkTitle: link instanceof HTMLAnchorElement ? getLinkTabTitle(link)?.trim() ?? '' : '',
    srcURL: media?.currentSrc || media?.src || '',
    mediaType: media instanceof HTMLImageElement ? 'image' : media instanceof HTMLVideoElement ? 'video' : 'none',
    selectionText,
    isEditable,
    editFlags: {
      canCut: isEditable && selectionText.length > 0,
      canCopy: selectionText.length > 0,
      canPaste: isEditable,
      canSelectAll: editable != null
    }
  }
}

async function open(event) {
  if (event.defaultPrevented) return
  if (!process.env.IS_ELECTRON) {
    if (!process.env.IS_CAPACITOR) openWebMenu(event)
    return
  }

  event.preventDefault()
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null
  const video = link ? getVideoLinkDetails(link) : null
  if (video) {
    openVideoLinkMenu(event, video)
    return
  }

  const request = ++openRequest
  contextLink = link
  const channel = link ? getChannelLinkDetails(link, getAppLinkUrl(link.href)) : null
  const tabId = event.target instanceof Element ? event.target.closest('.tab[data-tab-id]')?.dataset.tabId : null
  const selectedIds = store.getters.getSelectedTabIds
  const contextTabs = tabId
    ? store.getters.getTabs.filter(tab => selectedIds.includes(tabId) ? selectedIds.includes(tab.id) : tab.id === tabId)
    : []
  const deviceMenuItem = getTabDeviceMenuItem(contextTabs, t)
  const result = await window.ftElectron.contextMenu.open(getContextParameters(event))
  if (deviceMenuItem) {
    const copyIndex = result.items.findIndex(item => /^Context Menu\.Copy (?:YouTube )?Links?$/.test(item.labelKey))
    result.items.splice(copyIndex + 1, 0, deviceMenuItem)
  }
  if (event.target instanceof Element && event.target.matches('.topNav .searchInput .ft-input')) {
    const pasteIndex = result.items.findIndex(item => item.labelKey === 'Paste')
    result.items.splice(pasteIndex + 1, 0, {
      label: t('Context Menu.Paste and Search'),
      icon: ['fas', 'magnifying-glass'],
      enabled: true,
      run: () => window.dispatchEvent(new Event('opentubex:paste-and-search')),
    })
  }
  if (request !== openRequest || (result.items.length === 0 && !channel)) return

  touchFriendly.value = false
  updateModalSheet(event.target)
  fullscreenDockTheme.value = isInFullscreenDock(event.target)
  localItems.value = channel ? ref(getChannelLinkMenuItems(channel, t)) : null
  // Chromium reports no button for menus opened with Shift+F10 or the Menu key
  await showMenu(result.items, result.sessionId, event.clientX, event.clientY, request, event.button === -1)
}

/**
 * Replaces the browser's menu in the web version. Touch holds and the places
 * `keepsBrowserContextMenu` names keep it, as do places without any of our commands.
 * @param {MouseEvent} event
 */
function openWebMenu(event) {
  const target = event.target
  if (!(target instanceof Element) || (event instanceof PointerEvent && event.pointerType === 'touch') ||
    keepsBrowserContextMenu(event)) return

  const link = target.closest('a[href]')
  const video = link ? getVideoLinkDetails(link) : null
  if (video) {
    event.preventDefault()
    openVideoLinkMenu(event, video)
    return
  }

  const channel = link ? getChannelLinkDetails(link, getAppLinkUrl(link.href)) : null
  const menuItems = getWebContextMenuItems(target)
  if (menuItems.length === 0 && !channel) return

  event.preventDefault()
  touchFriendly.value = false
  updateModalSheet(event.target)
  fullscreenDockTheme.value = isInFullscreenDock(event.target)
  localItems.value = channel ? ref(getChannelLinkMenuItems(channel, t)) : null
  showMenu(menuItems, null, event.clientX, event.clientY, ++openRequest, event.button === -1)
}

/**
 * Opens the commands of video cards for a link to a video, such as one in a
 * description, with the selection and image commands of the browser's menu.
 * @param {MouseEvent} event
 * @param {import('../../helpers/youtube-link-context-menu').VideoLink} video
 */
function openVideoLinkMenu(event, video) {
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null
  openLocalMenu({
    detail: {
      items: ref(getVideoLinkMenuItems(video, { t, locale }, {
        morphFrom: link,
        hasPlaylistButton: link?.hasAttribute('data-has-playlist-button')
      })),
      x: event.clientX,
      y: event.clientY,
      contextEvent: event
    }
  })
}

/**
 * Ends the leave transition when the menu's fade-out does. Vue would also end
 * it on the animationend of the surface's open animation, which the menu
 * dispatches too, and cut the fade-out short after a quick dismissal.
 * @param {HTMLElement} element
 * @param {() => void} done
 */
function waitForFadeOut(element, done) {
  const fadeOut = element.getAnimations().find(animation => animation.animationName.startsWith('context-menu-fade-out'))
  if (fadeOut) fadeOut.finished.then(done, done)
  else done()
}

function closeLocalMenu(event) {
  if (localItems.value === event.detail) close()
}

watch(() => route.fullPath, () => close())

async function openLocalMenu(event) {
  const { items, trigger, contextEvent } = event.detail
  if (trigger && trigger === dismissedTrigger) {
    dismissedTrigger = null
    return
  }
  const request = ++openRequest
  contextLink = null
  touchFriendly.value = event.detail.touchFriendly === true
  // Button menus focus their button before they open.
  fullscreenDockTheme.value = isInFullscreenDock(contextEvent?.target ?? document.activeElement)
  localItems.value = items
  let contextualMenu = { items: [], sessionId: null }
  if (process.env.IS_ELECTRON && contextEvent) {
    const parameters = getContextParameters(contextEvent)
    if (parameters.mediaType === 'image' || parameters.selectionText) {
      // Video actions already provide the link commands. Retain image and
      // selected-text commands from the native context instead of duplicating links.
      window.ftElectron.tabs.setContextMenuTab({ tabId: null, surface: 'content' })
      contextualMenu = await window.ftElectron.contextMenu.open({ ...parameters, linkURL: '', linkText: '' })
    }
  } else if (!process.env.IS_CAPACITOR && contextEvent?.target instanceof Element) {
    contextualMenu.items = getWebContextMenuItems(contextEvent.target, { ignoreLinks: true })
  }
  if (request !== openRequest) return
  updateModalSheet(trigger ?? contextEvent?.target)
  // Menus open at the button that opened them, or else at the pointer.
  const { x, y } = trigger ? getTriggerAnchor(trigger) : event.detail
  await showMenu(contextualMenu.items, contextualMenu.sessionId, x, y, request, false, trigger)
}

/**
 * The corner of a menu button that its menu opens from.
 * @param {HTMLElement} trigger
 * @param {boolean} [above]
 */
function getTriggerAnchor(trigger, above = false) {
  const { left, right, top, bottom } = trigger.getBoundingClientRect()
  return { x: document.body.dir === 'rtl' ? right : left, y: above ? top : bottom }
}

/**
 * Places the menu at the pointer, or at the button that opened it: below, or
 * above where it only fits there.
 * @param {HTMLElement | null} trigger
 * @returns {Promise<import('../../helpers/popupPlacement').PopupPlacement | null>} null once the menu closed
 */
async function placeMenu(trigger) {
  const menu = menuRef.value
  if (!menu) return null
  const request = ++placementRequest
  const { x, y } = anchor.value
  // Menus open anywhere, including over the app chrome, but don't follow their
  // button behind it.
  const behindChrome = trigger !== null && trigger.getBoundingClientRect().bottom < getTopChromeBottom() + 4
  const placement = await placePopup(trigger ?? { getBoundingClientRect: () => new DOMRect(x, y, 0, 0), contextElement: menu }, menu, {
    placement: 'bottom-start',
    fallbackPlacements: trigger ? ['top-start'] : [],
    gap: 0,
    belowTopChrome: behindChrome,
    rtl: document.body.dir === 'rtl'
  })
  if (menuRef.value !== menu || !isOpen.value) return null
  if (request !== placementRequest) return placement
  lastPosition = { x: placement.left, y: placement.top }
  if (trigger) {
    const style = getFollowingPosition(menu, trigger, TRIGGER_ANCHOR, placement, 0)
    if (style === null) return placement
    followingStyle.value = style
    anchor.value = getTriggerAnchor(trigger, placement.side === 'top')
  }
  position.value = lastPosition
  return placement
}

/**
 * Keeps the menu at its button, and inside the window, while the page scrolls
 * or moves the button.
 * @param {HTMLElement} trigger
 */
async function followTrigger(trigger) {
  // The menu can outlive its button, such as one of a removed list row.
  if (!isRendered(trigger)) {
    followingStyle.value = null
    position.value = lastPosition
    return
  }
  if (await placeMenu(trigger) === null) return
  await nextTick()
  positionOpenSubmenu()
}

/**
 * @param {object[]} menuItems
 * @param {number | null} menuSessionId
 * @param {number} clientX
 * @param {number} clientY
 * @param {number} request
 * @param {boolean} [focusFirstItem]
 * @param {HTMLElement | null} [trigger] The button that opened the menu
 */
async function showMenu(menuItems, menuSessionId, clientX, clientY, request, focusFirstItem = false, trigger = null) {
  items.value = menuItems
  resolveItemFavicons(items.value)
  sessionId.value = menuSessionId
  anchorBottom.value = false
  submenuAnchorBottom.value = new Set()
  hoverMaxHeight.value = null
  hoverPointerType = null
  stopFollowingTrigger?.()
  setOpenTrigger(trigger)
  followingStyle.value = null
  position.value = { x: clientX, y: clientY }
  anchor.value = { x: clientX, y: clientY }
  submenusOpenStart.value = clientX > window.innerWidth / 2
  verticalTabLayout.value = document.querySelector('.app')?.classList.contains('verticalTabs') === true
  previousFocus = document.activeElement
  previousFocusContainer = previousFocus?.parentElement?.closest('[tabindex]') ?? null
  isOpen.value = true
  await nextTick()
  if (request !== openRequest || !menuRef.value) return

  scrollResizeObserver?.disconnect()
  const scrollports = [...menuRef.value.querySelectorAll('.menuScroll, .submenuScroll')]
  scrollResizeObserver = new ResizeObserver(() => {
    for (const scroller of scrollports) {
      clampOverlayScrollTop(scroller, scroller.querySelector(':scope > .menuContent'))
    }
    // Button menus follow their button instead, and are bottom sheets in narrow windows.
    if (localItems.value && menuRef.value && !trigger) {
      // In narrow windows, video menus expand fly-outs inline. Moving the menu up
      // to fit one that a mouse or pen hovers would move its entry out from under
      // the pointer, so the next click would land on the fly-out's items instead.
      // Such a menu keeps its place and scrolls; touch and keyboard still move it.
      const hoverExpanded = hoverPointerType !== 'touch' &&
        menuRef.value.querySelector('.submenuContainer:hover') !== null
      hoverMaxHeight.value = hoverExpanded ? window.innerHeight - position.value.y - 8 : null
      if (!hoverExpanded) {
        position.value = {
          ...position.value,
          y: Math.max(8, Math.min(position.value.y, window.innerHeight - menuRef.value.offsetHeight - 8))
        }
      }
    }
    positionOpenSubmenu()
  })
  for (const scroller of scrollports) {
    restoreOverlayScrollTop(scroller, 0)
    scrollResizeObserver.observe(scroller)
    scrollResizeObserver.observe(scroller.querySelector(':scope > .menuContent'))
  }

  if (trigger) {
    const stopTracking = trackPopupPlacement(trigger, menuRef.value, () => followTrigger(trigger), { ancestorScroll: true })
    stopFollowingTrigger = () => {
      stopFollowingTrigger = null
      stopTracking()
      trigger.style.removeProperty('anchor-name')
    }
  }
  const placement = await placeMenu(trigger)
  if (request !== openRequest || placement === null) return
  const { top, height, side, referenceRect } = placement
  const nearBottom = side === 'top' || (trigger !== null && referenceRect.top + referenceRect.height / 2 > top + height / 2)
  if (nearBottom && menuRows.value.some(row => row.nearAnchor)) {
    anchorBottom.value = true
    await nextTick()
    if (request !== openRequest || !menuRef.value) return
    const scroller = menuRef.value.querySelector('.menuScroll')
    if (scroller) restoreOverlayScrollTop(scroller, scroller.scrollHeight)
  }
  if (localItems.value || focusFirstItem) {
    const targetButton = (anchorBottom.value && menuRef.value.querySelector('button[data-near-anchor]:enabled')) ||
      menuRef.value.querySelector('button:enabled')
    // Focus opens the fly-out of an entry, which would cover the page before a pointer chose it.
    const opensFlyout = targetButton?.getAttribute('aria-haspopup') === 'menu' &&
      pointerPressedLast && store.getters.getOutlinesHidden
    ;(opensFlyout ? menuRef.value : targetButton)?.focus({ preventScroll: true })
  }
}

/** @param {HTMLElement | null} trigger */
function setOpenTrigger(trigger) {
  setMenuButtonExpanded(openTrigger, false)
  openTrigger?.removeAttribute('data-app-menu-open')
  openTrigger = trigger
  setMenuButtonExpanded(trigger, true)
  // Lets long lists release the button's row, see hasOpenPopup
  trigger?.setAttribute('data-app-menu-open', '')
}

function close(event) {
  if (event?.type === 'pointerdown') pointerPressedLast = true
  if (event?.target instanceof Element && event.target.closest('.contextMenu')) return
  dismissedTrigger = event?.type === 'pointerdown' && openTrigger?.contains(event.target) ? openTrigger : null
  setOpenTrigger(null)
  if (menuRef.value?.contains(document.activeElement)) restoreFocus()
  openRequest++
  scrollResizeObserver?.disconnect()
  if (menuRef.value) freezeFollowingPosition(menuRef.value)
  stopFollowingTrigger?.()
  isOpen.value = false
  modalSheet.value = null
  localItems.value = null
  touchFriendly.value = false
  fullscreenDockTheme.value = false
  anchorBottom.value = false
  submenuAnchorBottom.value = new Set()
  items.value = []
}

async function positionSubmenu(eventOrContainer) {
  const container = eventOrContainer instanceof HTMLElement
    ? eventOrContainer
    : eventOrContainer.currentTarget
  const submenu = container.querySelector(':scope > .submenu')
  // Narrow windows show it below its entry instead, where its rows keep their order.
  if (getComputedStyle(submenu).position === 'static') return
  const request = openRequest
  const opensAtStart = submenusOpenStart.value
  // Fly-outs follow the pointer's side, physically in both text directions.
  // Like the menu, they can cover the app chrome.
  const placement = await placePopup(container, submenu, {
    placement: opensAtStart ? 'left-start' : 'right-start',
    fallbackPlacements: [opensAtStart ? 'right-start' : 'left-start'],
    // Overlap the row a little, and line up the first item with it.
    gap: -2,
    alignmentOffset: -5,
    belowTopChrome: false,
    rtl: false
  })
  if (request !== openRequest || !submenu.isConnected) return
  const { top, height, referenceRect } = placement
  const opensToStart = placement.side === 'left'
  container.classList.toggle('submenuOpenStart', opensToStart)
  container.classList.toggle('submenuOpenEnd', !opensToStart)
  container.style.setProperty('--submenu-left', `${placement.left}px`)
  container.style.setProperty('--submenu-top', `${top}px`)

  const rowIndex = Number(container.dataset.rowIndex)
  if (menuRows.value[rowIndex]?.submenu?.some(child => child.nearAnchor)) {
    const nearBottom = referenceRect.top + referenceRect.height / 2 > top + height / 2
    if (submenuAnchorBottom.value.has(rowIndex) !== nearBottom) {
      const next = new Set(submenuAnchorBottom.value)
      if (nearBottom) next.add(rowIndex)
      else next.delete(rowIndex)
      submenuAnchorBottom.value = next
      nextTick().then(() => {
        if (request !== openRequest || !submenu.isConnected) return
        const scroller = submenu.querySelector('.submenuScroll')
        if (scroller) restoreOverlayScrollTop(scroller, nearBottom ? scroller.scrollHeight : 0)
      })
    }
  }
}

/**
 * @param {PointerEvent} event
 */
function rememberPointerType(event) {
  hoverPointerType = event.pointerType
}

function positionOpenSubmenu() {
  const container = menuRef.value?.querySelector(
    '.submenuContainer:hover, .submenuContainer:focus-within'
  )
  if (container instanceof HTMLElement) positionSubmenu(container)
}

/**
 * Entries with their own action run it, like the download entry opening the
 * download prompt. Touch has no hover, so a tap opens their submenu instead.
 * Keys and gamepads, whose clicks have no count, move into the submenu.
 * @param {object} item
 * @param {MouseEvent} event
 */
function openSubmenuOrRun(item, event) {
  if (item.run && !(event instanceof PointerEvent && ['touch', 'pen'].includes(event.pointerType))) {
    execute(item)
    return
  }
  if (event.detail === 0) focusSubmenu(event.currentTarget)
  else event.currentTarget.focus()
}

/** @param {HTMLElement} opener The entry that shows the submenu */
function focusSubmenu(opener) {
  const submenu = opener.parentElement.querySelector(':scope > .submenu')
  const target = submenu.querySelector('button[data-near-anchor]:enabled') ?? submenu.querySelector('button:enabled')
  target?.focus()
}

async function execute(item) {
  if (item.run) {
    const run = item.run
    const sheet = menuOfLink ? modalSheet.value : null
    close()
    // Before the sheet closes, as the link can morph into the tab the command opens.
    const running = run()
    if (sheet) leaveModalSheet(sheet)
    await running
    return
  }
  if (!item.actionId || sessionId.value == null) return

  const currentSessionId = sessionId.value
  const link = contextLink
  const sheet = menuOfLink ? modalSheet.value : null
  close()
  const run = () => window.ftElectron.contextMenu.execute(currentSessionId, item.actionId)
    .then(result => result && { id: result.tabId })
  let running
  if (link && NEW_TAB_LABEL_KEYS.has(item.labelKey)) {
    rememberLinkAvatar(link)
    running = morphIntoNewTab(link, run)
  } else {
    running = run()
  }
  if (sheet) leaveModalSheet(sheet)
  await running
}

/**
 * Lets the tab a link opens show the avatar the link showed, until its page loads.
 * @param {HTMLAnchorElement} link
 */
function rememberLinkAvatar(link) {
  const avatar = getLinkTabAvatar(link)
  if (!avatar) return
  try {
    const route = new URL(new URL(getAppLinkUrl(link.href)).hash.slice(1), 'https://opentubex.invalid')
    rememberOpenedTabAvatar(route.pathname, Object.fromEntries(route.searchParams), avatar)
  } catch {
    // Not a link within the app
  }
}

function localizedLabel(item) {
  if (!item.labelKey) return item.label

  const parameters = item.labelParameters ?? {}

  if (typeof parameters.count === 'number') {
    // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
    return t(item.labelKey, parameters, parameters.count)
  }

  // eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
  return t(item.labelKey, parameters)
}

function handleKeydown(event) {
  dismissedTrigger = null
  pointerPressedLast = false
  if (!isOpen.value) return
  if (event.key === 'Escape') {
    // Escape only closes the menu, so the player behind it stays in full window.
    event.preventDefault()
    event.stopPropagation()
    close()
    restoreFocus()
    return
  }
  // Like a native menu, the menu closes when focus moves on. Closing returns
  // focus to the opener first, so Tab continues from there.
  if (event.key === 'Tab') {
    close()
    return
  }
  if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return

  event.preventDefault()
  event.stopPropagation()
  const focused = document.activeElement
  const submenu = focused?.closest('.submenu')
  const rtl = document.body.dir === 'rtl'
  // A TV remote's arrows follow the side that the fly-out shows on.
  const flyoutSide = store.getters.getTelevision ? focused?.closest('.submenuContainer')?.classList : undefined
  const opensLeft = flyoutSide?.contains('submenuOpenStart') || (rtl && !flyoutSide?.contains('submenuOpenEnd'))
  const forward = event.key === (opensLeft ? 'ArrowLeft' : 'ArrowRight')
  const backward = event.key === (opensLeft ? 'ArrowRight' : 'ArrowLeft')
  if (submenu && backward) {
    submenu.parentElement.querySelector(':scope > button').focus()
    return
  }
  if (forward && menuRef.value?.contains(focused) && focused.getAttribute('aria-haspopup') === 'menu') {
    focusSubmenu(focused)
    return
  }
  const row = focused?.closest('.tabQuickActions, .tabColorPalette')
  const scope = (forward || backward) && row ? row : submenu ?? menuRef.value
  const buttons = [...scope.querySelectorAll('button:enabled')].filter(button => (
    scope !== menuRef.value || !button.closest('.submenu')
  ))
  const index = buttons.indexOf(focused)
  const step = event.key === 'ArrowUp' || backward ? -1 : 1
  const nextIndex = event.key === 'Home'
    ? 0
    : event.key === 'End'
      ? buttons.length - 1
      : index < 0 ? (step > 0 ? 0 : buttons.length - 1) : (index + step + buttons.length) % buttons.length
  buttons[nextIndex]?.focus()
}

onMounted(() => {
  document.addEventListener('contextmenu', open)
  window.addEventListener('opentubex:context-menu', openLocalMenu)
  window.addEventListener('opentubex:close-context-menu', closeLocalMenu)
  document.addEventListener('pointerdown', close, true)
  removeFullscreenListener = onFullscreenLayerChange(updateFullscreenTarget)
  window.addEventListener('blur', close)
  window.addEventListener('resize', close)
  window.addEventListener('keydown', handleKeydown, true)
  updateFullscreenTarget()
})

onBeforeUnmount(() => {
  scrollResizeObserver?.disconnect()
  stopFollowingTrigger?.()
  document.removeEventListener('contextmenu', open)
  window.removeEventListener('opentubex:context-menu', openLocalMenu)
  window.removeEventListener('opentubex:close-context-menu', closeLocalMenu)
  document.removeEventListener('pointerdown', close, true)
  removeFullscreenListener?.()
  window.removeEventListener('blur', close)
  window.removeEventListener('resize', close)
  window.removeEventListener('keydown', handleKeydown, true)
})
</script>

<style scoped src="./FtContextMenu.css" />
