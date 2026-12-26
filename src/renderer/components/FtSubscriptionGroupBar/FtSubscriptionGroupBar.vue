<template>
  <FtGroupBar
    ref="bar"
    :tabs="tabs"
    :active-id="activeGroupId"
    :editable-group="activeGroup"
    :panel-id="panelId"
    can-pin
    :pinned="activeGroupPinned"
    :single-line="singleLine"
    @select="selectGroup"
    @edit="openEditor"
    @toggle-pin="togglePinned"
  >
    <FtSubscriptionGroupEditor
      v-if="editorOpen"
      :group="editedGroup"
      @close="closeEditor"
      @created="selectGroup"
    />
  </FtGroupBar>
</template>

<script setup>
import { computed, defineAsyncComponent, nextTick, ref, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import FtGroupBar from '../FtGroupBar/FtGroupBar.vue'
import store from '../../store/index'
import { UNGROUPED_SUBSCRIPTION_GROUP_ID } from '../../helpers/subscription-groups'

const FtSubscriptionGroupEditor = defineAsyncComponent(() => import('../FtSubscriptionGroupEditor/FtSubscriptionGroupEditor.vue'))

defineProps({
  /** ID of the element whose content the groups filter */
  panelId: {
    type: String,
    default: null
  },
  /** Keeps the groups on one line, with a menu for the rest */
  singleLine: {
    type: Boolean,
    default: false
  }
})

const { t } = useI18n()

/** @type {import('vue').ComputedRef<import('../../helpers/subscription-groups').SubscriptionGroup[]>} */
const groups = computed(() => store.getters.getSubscriptionGroupList)
const activeGroup = computed(() => store.getters.getActiveSubscriptionGroup)
const activeGroupId = computed(() => store.getters.getActiveSubscriptionGroupId)

const tabs = computed(() => [
  { id: null, name: t('Subscription Groups.All') },
  ...groups.value,
  { id: UNGROUPED_SUBSCRIPTION_GROUP_ID, name: t('Subscription Groups.Ungrouped') },
])

const activeGroupPinned = computed(() => activeGroup.value !== null && store.getters.getPinnedSubscriptionGroupIds.includes(activeGroup.value.id))

/** @param {import('../../helpers/subscription-groups').SubscriptionGroup} group */
function togglePinned(group) {
  const pin = !store.getters.getPinnedSubscriptionGroupIds.includes(group.id)
  store.dispatch('updatePinnedSubscriptionGroupIds', ids => [...ids.filter(id => id !== group.id), ...pin ? [group.id] : []])
}

/** @param {string | null} groupId */
function selectGroup(groupId) {
  store.dispatch('selectSubscriptionGroup', groupId)
}

const bar = useTemplateRef('bar')
defineExpose({ focusTab: groupId => bar.value?.focusTab(groupId) })

const editorOpen = ref(false)
/** @type {import('vue').ShallowRef<import('../../helpers/subscription-groups').SubscriptionGroup | null>} */
const editedGroup = shallowRef(null)

/** @param {import('../../helpers/subscription-groups').SubscriptionGroup | null} group */
function openEditor(group) {
  editedGroup.value = group
  editorOpen.value = true
}

// The edit button is gone once its group is deleted, so All takes focus.
async function closeEditor() {
  const editedId = editedGroup.value?.id ?? null
  editorOpen.value = false
  editedGroup.value = null
  if (editedId === null || groups.value.some(group => group.id === editedId)) return
  await nextTick()
  bar.value?.focusTab(null)
}
</script>
