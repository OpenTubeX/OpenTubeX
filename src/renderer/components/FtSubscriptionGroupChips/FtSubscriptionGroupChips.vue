<template>
  <div class="preferenceChips">
    <button
      v-for="group in subscriptionGroups"
      :key="group.id"
      type="button"
      class="preferenceChip"
      role="checkbox"
      :aria-checked="isInGroup(group)"
      @click="toggleGroup(group)"
    >
      <FtIcon
        v-if="isInGroup(group) || group.icon"
        :icon="isInGroup(group) ? ['fas', 'check'] : getGroupIconProp(group.icon)"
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
  channelId: {
    type: String,
    required: true
  }
})

const emit = defineEmits(['new-group'])

const { t } = useI18n()

/** @type {import('vue').ComputedRef<import('../../helpers/subscription-groups').SubscriptionGroup[]>} */
const subscriptionGroups = computed(() => store.getters.getSubscriptionGroupList)

/** @param {import('../../helpers/subscription-groups').SubscriptionGroup} group */
function isInGroup(group) {
  return group.channelIds.includes(props.channelId)
}

/** @param {import('../../helpers/subscription-groups').SubscriptionGroup} group */
async function toggleGroup(group) {
  const saved = await store.dispatch('setChannelInSubscriptionGroup', {
    groupId: group.id,
    channelId: props.channelId,
    included: !isInGroup(group)
  })
  if (!saved) {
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
