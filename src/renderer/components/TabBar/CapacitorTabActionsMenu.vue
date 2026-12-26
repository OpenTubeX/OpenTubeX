<template>
  <FtBottomSheet
    ref="bottomSheetRef"
    :open="!!tab"
    :layer-class="['capacitorTabActionsBackdrop', `mode-${mode}`]"
    class="capacitorTabActions"
    role="menu"
    :aria-label="menuLabel"
    :can-dismiss-on-back="canDismissOnBack"
    :submenu="submenu"
    @dismiss="actions.closeTabActions()"
    @closed="finishClose"
  >
    <header class="capacitorTabActionHeader">
      <button
        v-if="activeMenu"
        ref="submenuBack"
        type="button"
        role="menuitem"
        class="submenuBack"
        @click="setMenu(null)"
      >
        <FtIcon
          :icon="['fas', 'arrow-left']"
          aria-hidden="true"
        />
        {{ t('Back') }}
      </button>
      <strong
        v-if="!activeMenu"
        dir="auto"
      >{{ title }}</strong>
    </header>
    <div
      ref="actionList"
      v-overlay-scrollbars
      class="capacitorTabActionList"
    >
      <div
        ref="actionContent"
        class="capacitorTabActionContent"
      >
        <button
          v-for="(item, index) in getMenuItems()"
          :key="`${activeMenu}-${index}`"
          type="button"
          role="menuitem"
          :aria-haspopup="item.submenu ? 'menu' : undefined"
          :aria-expanded="item.submenu ? false : undefined"
          :data-submenu="item.submenu"
          :disabled="item.disabled"
          :class="{ dangerAction: item.danger, submenuTrigger: item.submenu }"
          @click="item.submenu ? setMenu(item.submenu) : item.run()"
        >
          <FtIcon
            :icon="item.icon"
            aria-hidden="true"
          />
          <span>{{ item.label }}</span>
          <FtIcon
            v-if="item.submenu"
            :icon="['fas', 'chevron-right']"
            aria-hidden="true"
          />
        </button>
      </div>
    </div>
  </FtBottomSheet>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { clampOverlayScrollTop, restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { useI18n } from 'vue-i18n'
import { getTabDeviceMenuItem } from '../../helpers/tab-device-menu'
import FtBottomSheet from '../FtBottomSheet/FtBottomSheet.vue'
import { useScrollClamp } from '../../composables/useScrollClamp'

const props = defineProps({
  // The result of `useCapacitorTabActions()`, made reactive
  actions: {
    type: Object,
    required: true,
  },
  mode: {
    type: String,
    required: true,
    validator: value => ['phone', 'tablet'].includes(value),
  },
  showHistory: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['closed', 'history'])
const { t } = useI18n()
const tab = computed(() => props.actions.actionTab)
const title = computed(() => tab.value ? props.actions.tabTitle(tab.value) : '')
const bottomSheetRef = useTemplateRef('bottomSheetRef')
const sheetRef = computed(() => bottomSheetRef.value?.sheet ?? null)
const canDismissOnBack = () => !activeMenu.value
const submenu = { getElement: () => actionList.value, back: () => setMenu(null) }
const activeMenu = ref(null)
const deviceMenuItem = computed(() => getTabDeviceMenuItem(tab.value ? [tab.value] : [], t))
const menuLabel = computed(() => activeMenu.value === 'close'
  ? t('Context Menu.Close Tabs')
  : activeMenu.value === 'devices' ? t('Settings.Sync Settings.Open On Device') : title.value)
const actionList = useTemplateRef('actionList')
const actionContent = useTemplateRef('actionContent')
useScrollClamp(actionList, actionContent)
const submenuBack = useTemplateRef('submenuBack')
let mainScrollTop = 0
let previousFocus = null

function finishClose() {
  emit('closed')
  // Let the tablet parent release its inert state before focusing the opener.
  nextTick(() => {
    if (!tab.value && previousFocus?.isConnected && document.activeElement === document.body) {
      previousFocus.focus({ preventScroll: true })
    }
  })
}

function getMenuItems() {
  const { actions } = props
  if (activeMenu.value === 'close') {
    return Object.entries({
      before: t('Context Menu.Close Tabs Before'),
      after: t('Context Menu.Close Tabs After'),
      other: t('Context Menu.Close Other Tabs'),
    }).map(([position, label]) => ({
      label,
      icon: ['fas', 'rectangle-xmark'],
      danger: true,
      disabled: !actions.relatedTabIds[position].length,
      run: () => actions.closeRelatedTabs(position),
    }))
  }
  if (activeMenu.value === 'devices') {
    return deviceMenuItem.value?.submenu.map(({ label, icon, run }) => ({
      label,
      icon,
      run() {
        actions.closeTabActions()
        return run()
      },
    }))
  }
  const { isPinned, loadState } = tab.value
  const link = actions.actionTabShareLink
  return [
    { label: t('Context Menu.Select Tab'), icon: ['fas', 'check'], run: actions.selectActionTab },
    link && {
      label: link.isYouTube ? t('Context Menu.Copy YouTube Link') : t('Context Menu.Copy Link'),
      icon: link.isYouTube ? ['fab', 'youtube'] : ['fas', 'link'],
      run: actions.copyActionTabLink,
    },
    deviceMenuItem.value && {
      label: t('Settings.Sync Settings.Open On Device'),
      icon: ['fas', 'devices'],
      disabled: !deviceMenuItem.value.enabled,
      submenu: 'devices',
    },
    {
      label: isPinned ? t('Context Menu.Unpin Tab') : t('Context Menu.Pin Tab'),
      icon: ['fas', isPinned ? 'thumbtack-slash' : 'thumbtack'],
      run: actions.toggleActionTabPinned,
    },
    { label: t('Context Menu.Duplicate Tab'), icon: ['fas', 'clone'], run: actions.duplicateActionTab },
    { label: t('Context Menu.Reload Tab'), icon: ['fas', 'arrows-rotate'], run: actions.reloadActionTab },
    props.showHistory && { label: t('Tab Organizer.Tab History'), icon: ['fas', 'clock-rotate-left'], run: () => emit('history') },
    {
      label: loadState === 'unloaded' ? t('Context Menu.Load Tab') : t('Context Menu.Unload Tab'),
      icon: ['fas', loadState === 'unloaded' ? 'download' : 'right-from-bracket'],
      disabled: !actions.canToggleActionTabLoaded,
      run: actions.toggleActionTabLoaded,
    },
    { label: t('Context Menu.Close Tabs'), icon: ['fas', 'rectangle-xmark'], submenu: 'close' },
    { label: t('Close Tab'), icon: ['fas', 'xmark'], danger: true, run: actions.closeActionTab },
  ].filter(Boolean)
}

async function setMenu(menu) {
  const previousMenu = activeMenu.value
  if (menu) mainScrollTop = actionList.value?.scrollTop ?? 0
  activeMenu.value = menu
  await nextTick()
  if (!actionList.value) return
  restoreOverlayScrollTop(actionList.value, menu ? 0 : mainScrollTop)
  clampOverlayScrollTop(actionList.value, actionContent.value)
  const firstAction = actionList.value.querySelector('button:not(:disabled)')
  const target = menu
    ? firstAction ?? submenuBack.value
    : actionList.value.querySelector(`[data-submenu="${previousMenu}"]:not(:disabled)`) ?? firstAction
  target?.focus({ preventScroll: true })
}

watch(() => tab.value?.id, async (tabId, previousTabId) => {
  if (tabId && !previousTabId) previousFocus = document.activeElement
  activeMenu.value = null
  mainScrollTop = 0
  await nextTick()
  if (actionList.value) restoreOverlayScrollTop(actionList.value, 0)
  if (tab.value) sheetRef.value?.focus({ preventScroll: true })
})

</script>

<style scoped src="./CapacitorTabActionsMenu.css" />
