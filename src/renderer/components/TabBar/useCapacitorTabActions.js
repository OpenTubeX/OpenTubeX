import { computed, inject, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { MULTIPLE_TABS_CONFIRM_THRESHOLD } from '../../../constants'
import { getTabLink } from '../../helpers/platformPageLinks'
import { copyToClipboard, showToast } from '../../helpers/utils'
import { getCapacitorTabService } from '../../tabs/CapacitorTabService'
import { multipleTabsActionConfirmationKey } from '../../tabs/multipleTabsActionConfirmation'
import { tabMediaCoordinator } from '../../tabs/TabMediaCoordinator'

const noop = () => {}

/**
 * Shared phone and tablet tab actions.
 *
 * @param {object} options
 * @param {import('vue').ComputedRef<Array<object>>} options.tabs
 * @param {() => void} options.requestExit
 * @param {() => void | Promise<void>} [options.afterCreate]
 * @param {() => void | Promise<void>} [options.afterActivate]
 * @param {(tabId: string) => void | Promise<void>} [options.afterSelect]
 * @param {() => void | Promise<void>} [options.afterClose]
 * @param {() => void | Promise<void>} [options.afterDuplicate]
 * @param {() => void} [options.beforeOpenActions]
 * @param {() => void} [options.afterCloseActions]
 * @param {import('vue').ComputedRef<string | null>} [options.presentedTabId]
 * @param {boolean} [options.stopContextMenuPropagation]
 */
export function useCapacitorTabActions({
  tabs,
  requestExit,
  afterCreate = noop,
  afterActivate = noop,
  afterSelect = noop,
  afterClose = noop,
  afterDuplicate = noop,
  beforeOpenActions = noop,
  afterCloseActions = noop,
  presentedTabId = null,
  stopContextMenuPropagation = false,
}) {
  const { t } = useI18n()
  const multipleTabsActionConfirmation = inject(multipleTabsActionConfirmationKey, null)
  const selecting = ref(false)
  const selectedTabIds = ref(new Set())
  const closingTabs = ref(false)
  const runningSelectionAction = ref(false)
  watch(tabs, () => {
    selectedTabIds.value = new Set([...selectedTabIds.value].filter(id => tabs.value.some(tab => tab.id === id)))
  })
  const actionTabId = ref(null)
  const actionTab = computed(() => (
    tabs.value.find(tab => tab.id === actionTabId.value) ?? null
  ))
  const actionTabShareLink = computed(() => getTabLink(actionTab.value?.route?.fullPath))
  const canToggleActionTabLoaded = computed(() => {
    const tab = actionTab.value
    if (!tab || tab.loadState === 'mounting') return false
    return tab.loadState === 'unloaded' || tabs.value.length > 1
  })

  function tabTitle(tab) {
    return tab.contentTitle || tab.title || tab.route.fullPath
  }

  function isTabPlaying(tab) {
    return tab.isPlaying === true || tabMediaCoordinator.getPlaybackState(tab.id) === 'playing'
  }

  function tabAriaLabel(tab) {
    return [
      tabTitle(tab),
      ...(tab.isPinned ? [t('Tab Organizer.Pinned')] : []),
      ...(tab.isIncognito ? [t('Incognito Tab')] : []),
      ...(isTabPlaying(tab) ? [t('Tab Organizer.Playing')] : []),
      ...(tab.isUnloaded
        ? [tab.automaticallyUnloaded ? t('Automatically unloaded to free memory') : t('Tab Organizer.Unloaded')]
        : [])
    ].join(', ')
  }

  /**
   * Asks before closing, loading, or unloading several tabs, like on desktop.
   * @param {number} count
   * @param {'close' | 'load' | 'unload'} action
   */
  async function confirmMultipleTabsAction(count, action) {
    if (count < MULTIPLE_TABS_CONFIRM_THRESHOLD || !multipleTabsActionConfirmation) return true
    return await multipleTabsActionConfirmation.confirm(count, action)
  }

  async function createTab() {
    await getCapacitorTabService().createTab()
    await afterCreate()
  }

  async function createIncognitoTab() {
    await getCapacitorTabService().createTab(undefined, '', true, { incognito: true })
    await afterCreate()
  }

  function clearSelection() {
    selecting.value = false
    selectedTabIds.value = new Set()
  }

  /**
   * @param {string[]} tabIds
   */
  function selectAllTabs(tabIds) {
    selectedTabIds.value = new Set(tabIds)
  }

  function toggleTabSelection(tabId) {
    const ids = new Set(selectedTabIds.value)
    if (ids.has(tabId)) ids.delete(tabId)
    else ids.add(tabId)
    selectedTabIds.value = ids
  }

  async function selectActionTab() {
    if (!actionTab.value) return
    const tabId = actionTab.value.id
    selecting.value = true
    selectedTabIds.value = new Set([...selectedTabIds.value, tabId])
    closeTabActions()
    await nextTick()
    await afterSelect(tabId)
  }

  const relatedTabIds = computed(() => {
    const index = tabs.value.findIndex(tab => tab.id === actionTab.value?.id)
    const ids = list => list.filter(tab => !tab.isPinned).map(tab => tab.id)
    return index < 0
      ? { before: [], after: [], other: [] }
      : {
          before: ids(tabs.value.slice(0, index)),
          after: ids(tabs.value.slice(index + 1)),
          other: ids(tabs.value.filter(tab => tab.id !== actionTab.value.id)),
        }
  })

  /**
   * @param {string[]} ids
   * @param {boolean} [keepPinned] also keeps tabs that get pinned while the others close
   */
  async function closeTabIds(ids, keepPinned = false) {
    if (closingTabs.value || ids.length === 0) return
    closingTabs.value = true
    closeTabActions()
    try {
      if (!await confirmMultipleTabsAction(ids.length, 'close')) return
      // Keep a landing tab so every selected tab enters the closed-tab history.
      if (tabs.value.every(tab => ids.includes(tab.id))) {
        if (!await getCapacitorTabService().createTab()) return
      }
      for (const id of ids) {
        if (tabs.value.some(tab => tab.id === id && !(keepPinned && tab.isPinned))) {
          if (!await getCapacitorTabService().closeTab(id)) return
        }
      }
      clearSelection()
      await afterClose()
    } finally {
      closingTabs.value = false
    }
  }

  async function closeRelatedTabs(position) {
    await closeTabIds(relatedTabIds.value[position], true)
  }

  // Pinned tabs stay, as with the other actions that close several tabs.
  const unpinnedTabIds = computed(() => tabs.value.filter(tab => !tab.isPinned).map(tab => tab.id))

  async function closeAllTabs() {
    await closeTabIds(unpinnedTabIds.value, true)
  }

  async function closeSelectedTabs() {
    await closeTabIds([...selectedTabIds.value])
  }

  const selectedTabs = computed(() => tabs.value.filter(tab => selectedTabIds.value.has(tab.id)))
  const canPinSelectedTabs = computed(() => selectedTabs.value.some(tab => !tab.isPinned))
  const canUnpinSelectedTabs = computed(() => selectedTabs.value.some(tab => tab.isPinned))
  const canLoadSelectedTabs = computed(() => selectedTabs.value.some(tab => tab.loadState === 'unloaded'))
  const canUnloadTab = tab => tabs.value.length > 1 &&
    !['unloaded', 'mounting'].includes(tab.loadState) &&
    !(presentedTabId?.value === tab.id && !tab.isActive)
  const canUnloadSelectedTabs = computed(() => selectedTabs.value.some(canUnloadTab))
  const selectedTabLinks = computed(() => selectedTabs.value.map(tab => getTabLink(tab.route?.fullPath)))
  const canCopySelectedTabLinks = computed(() => (
    selectedTabLinks.value.length > 0 && selectedTabLinks.value.every(Boolean)
  ))

  async function runSelectedTabAction(action) {
    if (runningSelectionAction.value || closingTabs.value) return
    runningSelectionAction.value = true
    try {
      const service = getCapacitorTabService()
      const ids = selectedTabs.value.map(tab => tab.id)
      if (action === 'copy-links') {
        if (!canCopySelectedTabLinks.value) return
        const links = selectedTabLinks.value
        await copyToClipboard(links.map(link => link.url).join('\n'), links.every(link => link.isYouTube)
          ? { messageOnSuccess: t('Share.YouTube URL copied to clipboard') }
          : undefined)
        return
      }
      if (action === 'duplicate') {
        // Copies open in the background, so the selection stays in view
        for (const id of ids) await service.duplicateTab(id, false)
        clearSelection()
        return
      }
      if (action === 'load' || action === 'unload') {
        const count = selectedTabs.value.filter(action === 'load' ? tab => tab.loadState === 'unloaded' : canUnloadTab).length
        if (!await confirmMultipleTabsAction(count, action)) return
      }
      if (action === 'unload' && selectedTabs.value.some(canUnloadTab)) {
        const unselectedTabs = tabs.value.filter(tab => !ids.includes(tab.id))
        let landingReady = true
        if (unselectedTabs.length === 0) {
          landingReady = await service.createTab()
        } else {
          const activeTab = tabs.value.find(tab => tab.isActive && ids.includes(tab.id) && canUnloadTab(tab))
          const landingId = activeTab && service.findLoadedReplacementTabId(activeTab.id, new Set(ids))
          if (landingId) landingReady = await service.activateTab(landingId)
        }
        if (!landingReady) {
          showToast({
            message: t('Context Menu.Unload Tabs Failed'),
            icon: ['fas', 'circle-exclamation'],
          })
          return
        }
      }
      for (const id of ids) {
        const tab = tabs.value.find(candidate => candidate.id === id)
        if (!tab) continue
        if (action === 'pin' && !tab.isPinned) service.setPinned(id, true)
        if (action === 'unpin' && tab.isPinned) service.setPinned(id, false)
        if (action === 'load' && tab.loadState === 'unloaded') service.loadTab(id)
        if ((action === 'unload' && canUnloadTab(tab)) || action === 'reload') {
          try {
            if (action === 'unload') await service.unloadTab(id)
            else await service.reloadTab(id)
          } catch (error) {
            const label = action === 'unload' ? t('Context Menu.Unload Tabs') : t('Context Menu.Reload Tabs')
            showToast({
              message: `${label}: ${error?.message ?? String(error)}`,
              icon: ['fas', 'circle-exclamation'],
            })
          }
        }
      }
    } finally {
      runningSelectionAction.value = false
    }
  }

  async function activateTab(tabId) {
    if (selecting.value) {
      toggleTabSelection(tabId)
      return
    }
    await getCapacitorTabService().activateTab(tabId)
    await afterActivate()
  }

  async function closeTab(tabId) {
    if (tabs.value.length === 1) {
      closeTabActions()
      requestExit()
      return false
    }

    await getCapacitorTabService().closeTab(tabId)
    await afterClose()
    return true
  }

  function openTabActions(tabId) {
    beforeOpenActions()
    actionTabId.value = tabId
  }

  function closeTabActions() {
    actionTabId.value = null
    afterCloseActions()
  }

  function handleTabTargetKeydown(event, tabId) {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return

    event.preventDefault()
    if (stopContextMenuPropagation) event.stopPropagation()
    openTabActions(tabId)
  }

  function toggleActionTabPinned() {
    if (!actionTab.value) return

    getCapacitorTabService().setPinned(actionTab.value.id, !actionTab.value.isPinned)
    closeTabActions()
  }

  async function duplicateActionTab() {
    if (!actionTab.value) return

    await getCapacitorTabService().duplicateTab(actionTab.value.id)
    closeTabActions()
    await afterDuplicate()
  }

  async function copyActionTabLink() {
    const link = actionTabShareLink.value
    if (!link) return

    closeTabActions()
    await copyToClipboard(link.url, link.isYouTube
      ? { messageOnSuccess: t('Share.YouTube URL copied to clipboard') }
      : undefined)
  }

  async function reloadActionTab() {
    if (!actionTab.value) return

    const tabId = actionTab.value.id
    closeTabActions()
    await getCapacitorTabService().reloadTab(tabId)
  }

  async function toggleActionTabLoaded() {
    if (!actionTab.value || !canToggleActionTabLoaded.value) return

    const tab = actionTab.value
    closeTabActions()
    if (tab.loadState === 'unloaded') {
      getCapacitorTabService().loadTab(tab.id)
    } else {
      await getCapacitorTabService().unloadTab(tab.id)
    }
  }

  async function closeActionTab() {
    if (!actionTab.value) return

    const tabId = actionTab.value.id
    closeTabActions()
    await closeTab(tabId)
  }

  return {
    selecting,
    selectedTabIds,
    closingTabs,
    runningSelectionAction,
    canPinSelectedTabs,
    canUnpinSelectedTabs,
    canLoadSelectedTabs,
    canUnloadSelectedTabs,
    canCopySelectedTabLinks,
    selectedTabLinks,
    clearSelection,
    selectAllTabs,
    toggleTabSelection,
    selectActionTab,
    relatedTabIds,
    closeRelatedTabs,
    unpinnedTabIds,
    closeAllTabs,
    closeSelectedTabs,
    runSelectedTabAction,
    actionTab,
    actionTabShareLink,
    activateTab,
    canToggleActionTabLoaded,
    closeActionTab,
    closeTab,
    closeTabActions,
    createTab,
    createIncognitoTab,
    copyActionTabLink,
    duplicateActionTab,
    handleTabTargetKeydown,
    isTabPlaying,
    openTabActions,
    reloadActionTab,
    tabAriaLabel,
    tabTitle,
    toggleActionTabLoaded,
    toggleActionTabPinned,
  }
}
