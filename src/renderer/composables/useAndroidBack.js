import { computed, ref } from 'vue'

import {
  combineAndroidBackPreviews,
  getAndroidBackPage,
  getAndroidBackPlayer,
  getAndroidBackSheet,
  getAndroidBackView
} from '../helpers/androidBackGesture'
import { createAndroidBackDialogPreview } from '../helpers/androidBackDialog'
import { exitAndroidApp } from '../helpers/androidUi'
import { leaveWebosApp } from '../helpers/webosRemote'
import { getSettingsWindowIconButton, getUtilityWindowCloseKeyframes } from '../helpers/utilityWindowMorph'

const ANDROID_EXIT_PROMPT_VALUES = ['quit', 'cancel', 'neverAskAgain']

/**
 * Android's Back button and predictive Back gesture, and Back on webOS' remotes:
 * they close the topmost layer, go back in the presented tab, or ask to exit
 * the app on its root.
 * @param {object} options
 * @param {import('vuex').Store} options.store
 * @param {(key: string) => string} options.t
 * @param {{ back: (tabId: string) => Promise<unknown> } | null} options.navigation
 * @param {import('vue').Ref<string | null>} options.presentedTabId
 * @param {import('vue').Ref<boolean>} options.isSideNavOpen
 * @param {() => void} options.closeSideNav
 * @param {import('vue').Ref<boolean>} options.useWatchSideNavOverlay
 * @param {import('vue').Ref<boolean>} options.isLocaleRightToLeft
 * @param {import('vue').Ref<boolean>} options.isAnyPromptOpen
 * @param {import('vue').Ref<boolean>} options.settingsWindowOpen
 * @param {import('vue').Ref<boolean>} options.findbarVisible
 * @param {import('vue').Ref<{ back: () => void, sheet: HTMLElement | null } | null>} options.mobileContextMenu
 * @param {import('vue').Ref<boolean>} options.mobileContextMenuOpen
 * @param {() => boolean} options.hasVisibleGamepadLayer
 * @param {() => boolean} options.deactivateActiveRangeInput
 */
export function useAndroidBack({
  store,
  t,
  navigation,
  presentedTabId,
  isSideNavOpen,
  closeSideNav,
  useWatchSideNavOverlay,
  isLocaleRightToLeft,
  isAnyPromptOpen,
  settingsWindowOpen,
  findbarVisible,
  mobileContextMenu,
  mobileContextMenuOpen,
  hasVisibleGamepadLayer,
  deactivateActiveRangeInput,
}) {
  const showAndroidExitPrompt = ref(false)
  const androidExitPromptNames = computed(() => [
    t('Close Confirmation.Quit'),
    t('Cancel'),
    t('Close Confirmation.Never Ask Again')
  ])

  async function requestAndroidAppExit() {
    // Back leads from any webOS app to the TV's home screen without asking.
    if (process.env.IS_WEBOS) {
      await leaveWebosApp()
      return
    }
    if (!store.getters.getConfirmCloseApp) {
      await exitAndroidApp()
      return
    }

    showAndroidExitPrompt.value = true
  }

  /** @param {'quit' | 'cancel' | 'neverAskAgain' | null} option */
  async function handleAndroidExitPromptAnswer(option) {
    showAndroidExitPrompt.value = false
    if (option === 'neverAskAgain') {
      await store.dispatch('updateConfirmCloseApp', false)
    }
    if (option === 'quit' || option === 'neverAskAgain') {
      await exitAndroidApp()
    }
  }

  function getAndroidBackTarget() {
    const modalDialog = [...document.querySelectorAll('dialog:modal')].at(-1)
    const settingsWindow = settingsWindowOpen.value ? document.querySelector('.settingsWindow') : null
    const openDialog = [...document.querySelectorAll('dialog[open]')].at(-1)
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : document
    const prompt = [...document.querySelectorAll('.prompt:not([inert])')].at(-1)
    const phoneSearch = document.querySelector('.topNav.phoneSearchOpen')
    const phoneTabDialog = document.querySelector('.capacitorPhoneTabDialog')
    // A finger held at the screen's edge can take the focus from the organizer's menu.
    const tabLayer = document.querySelector('.phoneTabMenuLayer:not(.phone-tab-menu-leave-active) > .phoneTabMenu') ?? phoneTabDialog
    const tabTarget = tabLayer?.contains(focused) ? focused : tabLayer
    const searchTarget = phoneSearch?.contains(focused) ? focused : phoneSearch
    // Color pickers in settings are teleported out of the window they belong to.
    const colorPicker = document.querySelector('.colorPickerPopover')
    const colorPickerTarget = colorPicker?.contains(focused) ? focused : colorPicker
    // Focused popups inside a prompt or settings close before their window.
    const promptTarget = prompt?.contains(focused) ? focused : prompt
    return colorPickerTarget ?? modalDialog ?? promptTarget ?? (settingsWindow?.contains(focused) ? focused : settingsWindow) ?? openDialog ?? tabTarget ?? searchTarget ?? focused
  }

  async function handleAndroidBack() {
    // A remote's Back releases a slider before it closes the view around it.
    if (deactivateActiveRangeInput()) return
    if (mobileContextMenuOpen.value) {
      mobileContextMenu.value.back()
      return
    }

    const sideNavShown = isSideNavBackTarget()
    const hadOpenLayer = hasVisibleGamepadLayer() || sideNavShown
    const target = getAndroidBackTarget()
    const escapeEvent = new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      bubbles: true,
      cancelable: true,
    })

    if (sideNavShown) {
      closeSideNav()
      return
    }
    if (!target.dispatchEvent(escapeEvent) || hadOpenLayer) {
      return
    }
    if (document.fullscreenElement !== null) {
      await document.exitFullscreen()
      return
    }

    const tabId = presentedTabId.value
    if (tabId && store.getters.getTabHistoryState(tabId).canGoBack) {
      await navigation.back(tabId)
      return
    }

    await requestAndroidAppExit()
  }

  function shouldInterceptAndroidBack() {
    const tabId = presentedTabId.value
    return Boolean(store.getters.getConfirmCloseApp ||
      (tabId && store.getters.getTabHistoryState(tabId).canGoBack) ||
      isSideNavShown() || settingsWindowOpen.value || isAnyPromptOpen.value ||
      mobileContextMenuOpen.value ||
      document.fullscreenElement || document.querySelector('.ftVideoPlayer.fullWindow, .fullWindowCover, dialog[open], .topNav.phoneSearchOpen, .iconDropdown, [data-gamepad-active]') ||
      hasVisibleGamepadLayer())
  }

  /** Narrow layouts show the bottom navigation bar instead of the drawer. */
  function isSideNavShown() {
    return isSideNavOpen.value && window.matchMedia('(width > 680px)').matches
  }

  /** Back closes the side nav only when no layer is open above it. */
  function isSideNavBackTarget() {
    return isSideNavShown() && !isAnyPromptOpen.value && !settingsWindowOpen.value &&
      !mobileContextMenuOpen.value && !document.querySelector('dialog[open]') &&
      !getAndroidBackPopup(document.activeElement ?? document.body)
  }

  /** @param {Element} target */
  function getAndroidBackPopup(target) {
    const popup = target.closest?.('[data-settings-escape-scope], .iconDropdown, .colorPickerPopover, .contextMenu')
    if (popup) return popup
    const id = target.closest?.('[aria-expanded="true"][aria-controls]')?.getAttribute('aria-controls')
    const controlled = id ? document.getElementById(id) : null
    // Disclosure buttons also control panels, which Back does not close.
    return controlled?.matches('[role="listbox"], [role="menu"], [role="dialog"]') ? controlled : null
  }

  function getAndroidBackPreview() {
    if (mobileContextMenuOpen.value) {
      const sheet = mobileContextMenu.value.sheet
      return sheet ? getAndroidBackSheet(sheet) : null
    }
    if (isSideNavBackTarget()) {
      const drawer = document.querySelector('.sideNav')
      if (!drawer) return null
      const overlay = useWatchSideNavOverlay.value
      return createAndroidBackDialogPreview(drawer, handleAndroidBack, isSideNavBackTarget, () => overlay
        ? [
            { transform: 'translateX(0)' },
            { transform: `translateX(${(isLocaleRightToLeft.value ? 1 : -1) * drawer.getBoundingClientRect().width}px)` }
          ]
        // The rail pushes the page, so it collapses like the button does.
        : [{ inlineSize: getComputedStyle(drawer).inlineSize }, { inlineSize: 'var(--desktop-nav-rail-width)' }])
    }
    const target = getAndroidBackTarget()
    // FtMobileSheet's bottom sheets sit in a modal dialog, which is the target.
    const bottomSheet = target.closest?.('[data-bottom-sheet]') ?? target.querySelector?.(':scope > .bottomSheetLayer > [data-bottom-sheet]')
    const sheet = getAndroidBackSheet(bottomSheet) ?? getAndroidBackSheet(target)
    if (sheet && !target.classList.contains('compactSheet')) return sheet
    const popup = getAndroidBackPopup(target)
    if (popup) {
      return createAndroidBackDialogPreview(popup, handleAndroidBack, () =>
        popup.isConnected && getAndroidBackPopup(getAndroidBackTarget()) === popup)
    }
    const dialog = target.closest?.('.settingsWindow, .prompt, dialog[open]')
    if (dialog && !target.closest?.('[aria-expanded="true"]')) {
      // Back first ends the selection and keeps the window open, so the gesture doesn't preview closing it.
      if (dialog.querySelector('[data-android-back-selection]')) return null
      const nested = dialog.hasAttribute('data-android-back-nested')
      const isAvailable = () =>
        dialog.isConnected && dialog.hasAttribute('data-android-back-nested') === nested &&
        getAndroidBackTarget().closest?.('.settingsWindow, .prompt, dialog[open]') === dialog
      // Back returns to the dialog's previous view, which it uncovers like a page.
      if (nested) return getAndroidBackView(dialog)?.({ back: handleAndroidBack, isAvailable }) ?? null
      if (dialog.matches('.settingsWindow')) {
        // An opening morph owns the window. Ordinary Back closes it once the morph ends.
        if (store.getters.getSettingsWindowMorphing) return null
        // The gesture plays the morph into the header button, so closing must not replay it.
        return createAndroidBackDialogPreview(dialog, () => store.dispatch('hideSettingsWindow'), isAvailable, element =>
          getUtilityWindowCloseKeyframes(element, getSettingsWindowIconButton(store.getters.getSettingsWindowView)))
      }
      return createAndroidBackDialogPreview(dialog, handleAndroidBack, isAvailable)
    }
    const tabOverlay = target.closest?.('.capacitorPhoneTabOverlay')
    if (tabOverlay) {
      const isTarget = () => tabOverlay.isConnected && getAndroidBackTarget().closest?.('.capacitorPhoneTabOverlay') === tabOverlay
      const tabDialog = tabOverlay.querySelector('.capacitorPhoneTabDialog:not([inert]):not([data-closing-to-page])')
      // Back returns from tab history to open tabs inside the switcher.
      if (tabDialog?.hasAttribute('data-android-back-nested')) {
        return getAndroidBackView(tabDialog)?.({
          back: handleAndroidBack,
          isAvailable: () => isTarget() && tabDialog.isConnected && tabDialog.matches('[data-android-back-nested]:not([inert]):not([data-closing-to-page])')
        }) ?? null
      }
      const isClosing = () => isTarget() && !tabOverlay.querySelector('.capacitorPhoneTabDialog:is([inert], [data-android-back-nested], [data-closing-to-page])')
      if (!isClosing()) return null
      return createAndroidBackDialogPreview(tabOverlay, handleAndroidBack, isClosing, () => [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: 'scale(0.94)' }
      ])
    }
    const search = target.closest?.('.topNav.phoneSearchOpen')
    const searchContainer = search?.querySelector('.searchContainer')
    if (searchContainer) {
      return createAndroidBackDialogPreview(searchContainer, handleAndroidBack, () =>
        searchContainer.isConnected && getAndroidBackTarget().closest?.('.topNav.phoneSearchOpen') === search, () => [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: `translateX(${isLocaleRightToLeft.value ? -24 : 24}px)` }
      ])
    }
    const tabId = presentedTabId.value
    // Back closes the findbar before it changes history.
    if (!tabId || settingsWindowOpen.value || isAnyPromptOpen.value || findbarVisible.value || hasVisibleGamepadLayer() ||
      document.fullscreenElement || document.querySelector('dialog[open], .topNav.phoneSearchOpen')) return null
    return combineAndroidBackPreviews([
      getAndroidBackPlayer(tabId),
      getAndroidBackPage(tabId)?.({
        back: handleAndroidBack,
        isAvailable: () => presentedTabId.value === tabId && store.getters.getTabHistoryState(tabId).canGoBack
      })
    ])
  }

  return {
    ANDROID_EXIT_PROMPT_VALUES,
    showAndroidExitPrompt,
    androidExitPromptNames,
    requestAndroidAppExit,
    handleAndroidExitPromptAnswer,
    handleAndroidBack,
    shouldInterceptAndroidBack,
    getAndroidBackPreview,
  }
}
