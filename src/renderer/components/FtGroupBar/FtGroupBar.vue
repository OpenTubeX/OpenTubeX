<template>
  <div class="ftGroupBar">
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
    <div class="groupActions">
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
import { nextTick } from 'vue'
import { useI18n } from 'vue-i18n'

import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtTabs from '../FtTabs/FtTabs.vue'

import store from '../../store/index'
import { getGroupIconProp } from '../../helpers/groups'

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
