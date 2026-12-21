<template>
  <div class="preferenceChips">
    <button
      v-for="group in subscriptionGroups"
      :key="group.id"
      type="button"
      class="preferenceChip"
      role="checkbox"
      :aria-checked="groupStates.get(group.id)"
      @click="toggleGroup(group)"
    >
      <FtIcon
        v-if="groupStates.get(group.id) !== false || group.icon"
        :icon="stateIcon(group)"
        aria-hidden="true"
      />
      <bdi>{{ group.name }}</bdi>
    </button>
    <button
      type="button"
      class="preferenceChip newGroupChip"
      @click="emit('new-group')"
    >
      <FtIcon
        :icon="['fas', 'plus']"
        aria-hidden="true"
      />
      <bdi>{{ t('Subscription Groups.New Group') }}</bdi>
    </button>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import store from '../../store/index'

import { getGroupIconProp } from '../../helpers/groups'
import { showToast } from '../../helpers/utils'

const props = defineProps({
  /** The channels that the chips add to and remove from the groups */
  channelIds: {
    type: Array,
    required: true
  }
})

const emit = defineEmits(['new-group', 'changed'])

const { t } = useI18n()

/** @type {import('vue').ComputedRef<import('../../helpers/subscription-groups').SubscriptionGroup[]>} */
const subscriptionGroups = computed(() => store.getters.getSubscriptionGroupList)

/**
 * Whether all, some (`'mixed'`) or none of the channels are in each group
 * @type {import('vue').ComputedRef<Map<string, boolean | 'mixed'>>}
 */
const groupStates = computed(() => {
  return new Map(subscriptionGroups.value.map(group => {
    const members = new Set(group.channelIds)
    const count = props.channelIds.filter(channelId => members.has(channelId)).length
    return [group.id, count === 0 ? false : count === props.channelIds.length || 'mixed']
  }))
})

/** @param {import('../../helpers/subscription-groups').SubscriptionGroup} group */
function stateIcon(group) {
  switch (groupStates.value.get(group.id)) {
    case true:
      return ['fas', 'check']
    case 'mixed':
      return ['fas', 'minus']
    default:
      return getGroupIconProp(group.icon)
  }
}

/**
 * Adds every channel to the group, or removes them when all are in it
 * @param {import('../../helpers/subscription-groups').SubscriptionGroup} group
 */
async function toggleGroup(group) {
  const saved = await store.dispatch('setChannelsInSubscriptionGroup', {
    groupId: group.id,
    memberIds: props.channelIds,
    included: groupStates.value.get(group.id) !== true
  })
  if (saved) {
    emit('changed')
  } else {
    showToast({ message: t('Subscription Groups.Save Failed'), icon: ['fas', 'circle-exclamation'] })
  }
}
</script>

<style scoped src="../FtSubscriptionPreferences/preferenceChips.css" />

<style scoped>
/* An action among the group checkboxes */
.newGroupChip {
  border-style: dashed;
  color: var(--secondary-text-color);
}
</style>
