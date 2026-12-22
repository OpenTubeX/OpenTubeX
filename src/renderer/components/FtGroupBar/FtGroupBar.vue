<template>
  <div
    ref="bar"
    class="ftGroupBar"
    :class="{ singleLine }"
  >
    <FtTabs
      class="groupTabs"
      role="tablist"
      :aria-label="t('Subscription Groups.Groups')"
    >
      <button
        v-for="tab in tabs"
        :key="tab.id ?? ''"
        :ref="element => setTabRef(tab.id, element)"
        class="groupTab"
        :class="{ overflowedTab: overflowIds.includes(tab.id) }"
        type="button"
        role="tab"
        :aria-selected="activeId === tab.id"
        :aria-controls="panelId"
        :tabindex="activeId === tab.id ? 0 : -1"
        :data-group-id="tab.id ?? ''"
        @click="selectGroup(tab.id)"
        @keydown.left.right.home.end="switchGroup($event, tab.id)"
      >
        <FtIcon
          v-if="tab.icon"
          :icon="getGroupIconProp(tab.icon)"
          aria-hidden="true"
        />
        <span
          class="groupName"
          dir="auto"
        >{{ tab.name }}</span>
      </button>
    </FtTabs>
    <!-- On one line, the groups that don't fit and the group actions open from here -->
    <button
      v-if="singleLine"
      ref="moreButton"
      class="moreChip"
      type="button"
      aria-haspopup="menu"
      :aria-label="overflowIds.length > 0
        ? `${t('Channels.More Groups', { count: overflowIds.length })}, ${t('Video.More Options')}`
        : t('Video.More Options')"
      :title="t('Video.More Options')"
      @click="openMoreMenu"
    >
      <template v-if="overflowIds.length > 0">
        {{ t('Channels.More Groups', { count: overflowIds.length }) }}
      </template>
      <FtIcon
        v-else
        :icon="['fas', 'ellipsis']"
        aria-hidden="true"
      />
    </button>
    <div
      v-else
      class="groupActions"
    >
      <FtIconButton
        v-if="canPin && editableGroup !== null"
        class="groupAction"
        :title="pinned ? t('User Playlists.Unpin from Navigation') : t('User Playlists.Pin to Navigation')"
        :icon="['fas', pinned ? 'thumbtack-slash' : 'thumbtack']"
        :aria-pressed="pinned"
        :theme="pinned ? 'secondary' : 'base-no-default'"
        :padding="8"
        :size="18"
        @click="emit('toggle-pin', editableGroup)"
      />
      <FtIconButton
        v-if="editableGroup !== null"
        class="groupAction"
        :title="t('Subscription Groups.Edit Group')"
        :icon="['fas', 'pencil']"
        theme="base-no-default"
        :padding="8"
        :size="18"
        @click="emit('edit', editableGroup)"
      />
      <button
        class="newGroupChip"
        type="button"
        @click="emit('edit', null)"
      >
        <FtIcon
          :icon="['fas', 'plus']"
          aria-hidden="true"
        />
        {{ t('Subscription Groups.New Group') }}
      </button>
    </div>
    <!-- The group editor -->
    <slot />
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtTabs from '../FtTabs/FtTabs.vue'

import store from '../../store/index'
import { openButtonMenu } from '../../helpers/buttonMenu'
import { getGroupIconProp } from '../../helpers/groups'
import { isRendered } from '../../helpers/rendered'

const props = defineProps({
  /**
   * The All tab with the ID `null`, then the groups and other filters. Show
   * the bar only once a group exists, and offer creating the first one elsewhere.
   * @type {import('vue').PropType<{ id: string | null, name: string, icon?: import('../../helpers/groups').GroupIcon }[]>}
   */
  tabs: {
    type: Array,
    required: true
  },
  activeId: {
    type: String,
    default: null
  },
  /** The selected group, which the edit button edits, if it is one */
  editableGroup: {
    type: Object,
    default: null
  },
  /** ID of the element whose content the groups filter */
  panelId: {
    type: String,
    default: null
  },
  /** Whether the selected group can be pinned to the navigation */
  canPin: {
    type: Boolean,
    default: false
  },
  /** Whether the selected group is pinned to the navigation */
  pinned: {
    type: Boolean,
    default: false
  },
  /**
   * Keeps the groups on one line instead of wrapping them. The groups that
   * don't fit, apart from the selected one, and the group actions move into
   * a menu at the end of the line.
   */
  singleLine: {
    type: Boolean,
    default: false
  }
})

// `edit` passes the group to edit, or `null` to create one. `toggle-pin` passes the selected group.
const emit = defineEmits(['select', 'edit', 'toggle-pin'])

const { t } = useI18n()

/** @type {Map<string | null, HTMLElement>} */
const tabRefs = new Map()

/**
 * @param {string | null} groupId
 * @param {Element | import('vue').ComponentPublicInstance | null} element
 */
function setTabRef(groupId, element) {
  if (element instanceof HTMLElement) {
    tabRefs.set(groupId, element)
  } else {
    tabRefs.delete(groupId)
  }
}

/** @param {string | null} groupId */
function selectGroup(groupId) {
  if (groupId !== props.activeId) emit('select', groupId)
}

/** @param {string | null} groupId */
function focusTab(groupId) {
  tabRefs.get(groupId)?.focus()
}

defineExpose({ focusTab })

const bar = useTemplateRef('bar')
const moreButton = useTemplateRef('moreButton')
/**
 * The groups that don't fit onto the line. They stay laid out, out of the
 * row, so every width is known whichever groups are shown or selected.
 * @type {import('vue').Ref<(string | null)[]>}
 */
const overflowIds = ref([])

/** @param {string} value */
function px(value) {
  return Number.parseFloat(value) || 0
}

function updateOverflow() {
  const container = bar.value
  const more = moreButton.value
  if (!props.singleLine || !container || !more) {
    if (overflowIds.value.length > 0) overflowIds.value = []
    return
  }
  // A background tab keeps its layout without rendering it.
  if (!isRendered(container)) return

  const style = getComputedStyle(container)
  const gap = px(style.columnGap)
  const moreWidth = more.getBoundingClientRect().width
  container.style.setProperty('--group-bar-menu-size', `${moreWidth + gap}px`)
  const available = container.getBoundingClientRect().width - px(style.paddingInlineStart) - px(style.paddingInlineEnd) -
    moreWidth + 0.5
  const tabs = props.tabs.map(tab => ({ id: tab.id, width: tabRefs.get(tab.id)?.getBoundingClientRect().width ?? 0 }))
  // Each chip with the gap after it, before the next chip or the menu button
  const rowWidth = items => items.reduce((sum, tab) => sum + tab.width + gap, 0)

  let count = 0
  while (count < tabs.length && rowWidth(tabs.slice(0, count + 1)) <= available) count++
  // The selected group always keeps its chip, after the ones that fit beside it.
  const selected = tabs.findIndex(tab => tab.id === props.activeId)
  if (selected >= count) {
    count = 0
    while (count < selected && rowWidth([...tabs.slice(0, count + 1), tabs[selected]]) <= available) count++
  }
  const overflow = tabs.filter((tab, index) => index >= count && index !== selected).map(tab => tab.id)
  if (overflow.join('\n') !== overflowIds.value.join('\n')) overflowIds.value = overflow
}

/** @type {ResizeObserver | null} */
let resizeObserver = null

function observeOverflow() {
  resizeObserver?.disconnect()
  if (!props.singleLine || !bar.value) {
    updateOverflow()
    return
  }
  resizeObserver ??= new ResizeObserver(updateOverflow)
  // The chips change width without resizing the bar, such as with their names.
  resizeObserver.observe(bar.value)
  for (const tab of tabRefs.values()) resizeObserver.observe(tab)
  if (moreButton.value) resizeObserver.observe(moreButton.value)
}

onMounted(observeOverflow)
onBeforeUnmount(() => resizeObserver?.disconnect())
watch(() => [props.singleLine, props.tabs], () => nextTick(observeOverflow))
// The selected group swaps in before the page paints.
watch(() => props.activeId, updateOverflow, { flush: 'post' })

const moreMenuItems = computed(() => {
  const overflow = new Set(overflowIds.value)
  const overflowTabs = props.tabs.filter(tab => overflow.has(tab.id)).map(tab => ({
    type: 'radio',
    label: tab.name,
    icon: tab.icon ? getGroupIconProp(tab.icon) : undefined,
    checked: false,
    enabled: true,
    run: () => selectGroup(tab.id)
  }))
  const group = props.editableGroup
  const actions = [
    ...group !== null
      ? [{ label: t('Subscription Groups.Edit Group'), icon: ['fas', 'pencil'], enabled: true, run: () => emit('edit', group) }]
      : [],
    ...props.canPin && group !== null
      ? [{
          label: props.pinned ? t('User Playlists.Unpin from Navigation') : t('User Playlists.Pin to Navigation'),
          icon: ['fas', props.pinned ? 'thumbtack-slash' : 'thumbtack'],
          enabled: true,
          run: () => emit('toggle-pin', group)
        }]
      : [],
    { label: t('Subscription Groups.New Group'), icon: ['fas', 'plus'], enabled: true, run: () => emit('edit', null) }
  ]
  return overflowTabs.length > 0 ? [...overflowTabs, { type: 'separator' }, ...actions] : actions
})

function openMoreMenu() {
  openButtonMenu(moreButton.value, moreMenuItems, t('Subscription Groups.Groups'))
}

/**
 * @param {KeyboardEvent} event
 * @param {string | null} focusedGroupId
 */
function switchGroup(event, focusedGroupId) {
  // Alt+Left and Alt+Right navigate back and forward
  if (event.altKey) return
  event.preventDefault()

  const ids = props.tabs.map(tab => tab.id)
  let index = ids.indexOf(focusedGroupId)
  // The tabs follow the reading direction, so left points back in RTL.
  const forward = (event.key === 'ArrowRight') !== (getComputedStyle(event.currentTarget).direction === 'rtl')

  if (event.key === 'Home') {
    index = 0
  } else if (event.key === 'End') {
    index = ids.length - 1
  } else if (forward) {
    index = index >= ids.length - 1 ? 0 : index + 1
  } else {
    index = index <= 0 ? ids.length - 1 : index - 1
  }

  const groupId = ids[index]
  selectGroup(groupId)
  nextTick(() => focusTab(groupId))
  store.dispatch('showOutlines')
}
</script>

<style scoped src="./FtGroupBar.css" />
