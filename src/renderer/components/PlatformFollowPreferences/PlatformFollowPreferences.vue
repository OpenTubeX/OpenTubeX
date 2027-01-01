<template>
  <div>
    <!-- Like the notification chips of YouTube channels -->
    <div
      v-if="notificationTypes.length > 0"
      role="group"
      class="preferenceSection"
      :class="{ notificationsOff }"
      :aria-labelledby="`${id}-notifications`"
    >
      <p
        :id="`${id}-notifications`"
        class="preferenceLabel"
      >
        <FtIcon
          :icon="['fas', 'bell']"
        />
        {{ t('Channel.Notify about new uploads') }}
      </p>
      <div class="preferenceChips">
        <button
          v-for="type in notificationTypes"
          :key="type.id"
          type="button"
          class="preferenceChip"
          role="checkbox"
          :aria-checked="type.state"
          @click="toggle(type.id)"
        >
          <FtIcon
            :icon="type.state === true ? ['fas', 'check'] : type.state === 'mixed' ? ['fas', 'minus'] : type.icon"
          />
          {{ type.label }}
        </button>
      </div>
    </div>
    <FtDailyVideoLimit
      :limit="dailyLimit"
      @update="updateDailyLimit"
    />
    <div
      v-if="autoplayState !== null"
      class="togglePreference"
    >
      <FtIcon
        class="togglePreferenceIcon"
        :icon="['fas', 'circle-play']"
      />
      <FtToggleSwitch
        :label="t('Subscriptions.Platforms.Play Live Streams Automatically')"
        :description="t('Subscriptions.Platforms.Play Live Streams Automatically Description')"
        :default-value="autoplayState === true"
        :indeterminate="autoplayState === 'mixed'"
        compact
        trailing
        controlled
        @change="updateAutoplay"
      />
    </div>
    <div
      v-if="refreshErrorsHidden"
      class="hiddenRefreshErrors"
    >
      <FtButton
        :label="t('Channel.Show refresh errors')"
        :icon="['fas', 'eye']"
        variant="text"
        size="extra-small"
        @click="showRefreshErrors"
      />
    </div>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../FtButton/FtButton.vue'
import FtDailyVideoLimit from '../FtDailyVideoLimit/FtDailyVideoLimit.vue'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'

import { usePlatformFollowSettings } from '../../composables/usePlatformFollowSettings'

const props = defineProps({
  /** The followed channels that the settings change */
  channels: {
    /** @type {import('vue').PropType<import('../../helpers/platformFeed').FollowedChannel[]>} */
    type: Array,
    required: true
  },
  notificationsOff: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['toggle-notification'])

const { t } = useI18n()
const id = useId()

const {
  notificationTypes,
  dailyLimit,
  refreshErrorsHidden,
  autoplayState,
  toggleNotification,
  updateDailyLimit,
  showRefreshErrors,
  updateAutoplay
} = usePlatformFollowSettings(() => props.channels)

/** @param {import('../../helpers/platformFeed').PlatformNotificationType} type */
function toggle(type) {
  emit('toggle-notification')
  toggleNotification(type)
}
</script>

<style scoped src="../FtSubscriptionPreferences/preferenceChips.css" />
<style scoped src="../FtSubscriptionPreferences/FtSubscriptionPreferences.css" />

<style scoped>
/* Its description wraps instead of widening the popover past the chips. */
.togglePreference :deep(.switch-ctn) {
  contain: inline-size;
  flex: 1 1 auto;
}
</style>
