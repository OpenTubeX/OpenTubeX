<template>
  <div class="subscriptionPreferences">
    <div
      v-for="group in feedTypeGroups"
      :key="group.key"
      role="group"
      class="preferenceSection"
      :class="{ notificationsOff: group.key === 'notificationFeedTypes' && notificationsOff }"
      :aria-labelledby="`${id}-${group.key}`"
    >
      <p
        :id="`${id}-${group.key}`"
        class="preferenceLabel"
      >
        <FtIcon
          :icon="group.icon"
        />
        {{ group.label }}
      </p>
      <div class="preferenceChips">
        <button
          v-for="feedType in feedTypes"
          :key="feedType.id"
          type="button"
          class="preferenceChip"
          role="checkbox"
          :aria-checked="group.states[feedType.id]"
          :disabled="group.key === 'notificationFeedTypes' && feedTypeStates[feedType.id] === false"
          @click="emit('toggle-feed-type', feedType.id, group.key)"
        >
          <FtIcon
            :icon="chipIcon(group.states[feedType.id], feedType.icon)"
          />
          {{ feedType.label }}
        </button>
      </div>
    </div>
    <FtDailyVideoLimit
      v-model:draft="dailyVideoLimitDraft"
      :limit="dailyVideoLimit"
      :choices="['global', 'unlimited']"
      @update="value => emit('update-daily-video-limit', value)"
    />
    <div
      v-if="showMembersOnly !== null"
      class="togglePreference membersOnlyPreference"
    >
      <FtIcon
        class="togglePreferenceIcon"
        :icon="['fas', 'users']"
      />
      <FtToggleSwitch
        :label="t('Channel.Show members-only videos')"
        :default-value="showMembersOnly === true"
        :indeterminate="showMembersOnly === 'mixed'"
        compact
        trailing
        controlled
        @change="value => emit('update-show-members-only', value)"
      />
    </div>
    <div
      v-if="trackRemovedVideos !== null"
      class="togglePreference"
    >
      <FtIcon
        class="togglePreferenceIcon"
        :icon="['fas', 'link-slash']"
      />
      <FtToggleSwitch
        :label="t('Channel.Track removed videos')"
        :default-value="trackRemovedVideos === true"
        :indeterminate="trackRemovedVideos === 'mixed'"
        compact
        trailing
        controlled
        @change="value => emit('update-track-removed-videos', value)"
      />
    </div>
    <!-- Only errors hidden from the subscriptions page can be shown again here -->
    <div
      v-if="refreshErrorsHidden"
      class="hiddenRefreshErrors"
    >
      <FtButton
        :label="t('Channel.Show refresh errors')"
        :icon="['fas', 'eye']"
        variant="text"
        size="extra-small"
        @click="emit('show-refresh-errors')"
      />
    </div>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../FtButton/FtButton.vue'
import FtDailyVideoLimit from '../FtDailyVideoLimit/FtDailyVideoLimit.vue'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'

import { getSubscriptionFeedTypeOptions } from '../../helpers/subscription-channels'

/** @typedef {boolean | 'mixed'} CheckState */

const props = defineProps({
  /** Checked state of each feed type, keyed by feed type. */
  feedTypeStates: {
    type: Object,
    required: true
  },
  /** Checked state of each notification feed type; `null` hides the section. */
  notificationFeedTypeStates: {
    type: Object,
    default: null
  },
  notificationsOff: {
    type: Boolean,
    default: false
  },
  /** A count, `null` for unlimited, `undefined` for the global setting, or `'mixed'`. */
  dailyVideoLimit: {
    type: [Number, String],
    default: undefined
  },
  /** `null` hides the members-only switch. */
  showMembersOnly: {
    type: [Boolean, String],
    default: null
  },
  refreshErrorsHidden: {
    type: Boolean,
    default: false
  },
  /** `null` hides the removed video tracking switch. */
  trackRemovedVideos: {
    type: [Boolean, String],
    default: null
  }
})

const emit = defineEmits(['toggle-feed-type', 'update-daily-video-limit', 'update-show-members-only', 'show-refresh-errors', 'update-track-removed-videos'])

const { t } = useI18n()
const id = useId()

const feedTypes = computed(() => getSubscriptionFeedTypeOptions(t))
const feedTypeGroups = computed(() => [
  { key: 'feedTypes', label: t('Channel.Show in subscription feed'), icon: ['fas', 'subscriptions'], states: props.feedTypeStates },
  ...(props.notificationFeedTypeStates
    ? [{ key: 'notificationFeedTypes', label: t('Channel.Notify about new uploads'), icon: ['fas', 'bell'], states: props.notificationFeedTypeStates }]
    : [])
])

/**
 * @param {CheckState} state
 * @param {string[]} feedTypeIcon
 */
function chipIcon(state, feedTypeIcon) {
  if (state === true) return ['fas', 'check']
  if (state === 'mixed') return ['fas', 'minus']
  return feedTypeIcon
}

// Bind it with v-model to remember the count while this component is unmounted.
const dailyVideoLimitDraft = defineModel('dailyVideoLimitDraft', { type: Number })
</script>

<style scoped src="./preferenceChips.css" />
<style scoped src="./FtSubscriptionPreferences.css" />
