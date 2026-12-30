<template>
  <div
    role="group"
    class="preferenceSection"
    :aria-labelledby="id"
  >
    <p
      :id="id"
      class="preferenceLabel"
    >
      <FtIcon
        :icon="['fas', 'calendar-day']"
      />
      {{ t('Channel.Videos per day') }}
    </p>
    <div class="dailyVideoLimit">
      <button
        v-for="option in choices"
        :key="option"
        type="button"
        class="dailyVideoLimitOption"
        :aria-pressed="value === option"
        @click="emit('update', option)"
      >
        {{ option === 'global' ? t('Channel.Use global setting') : t('Channel.Unlimited') }}
      </button>
      <div
        class="dailyVideoLimitStepper"
        :class="{ active: count !== null }"
      >
        <button
          type="button"
          :title="t('Channel.Fewer videos per day')"
          :aria-label="t('Channel.Fewer videos per day')"
          :aria-disabled="draft <= 1"
          @click="step(-1)"
        >
          <FtIcon
            :icon="['fas', 'minus']"
          />
        </button>
        <button
          type="button"
          class="dailyVideoLimitCount"
          :aria-pressed="count !== null"
          @click="emit('update', String(draft))"
        >
          {{ draft }}
        </button>
        <button
          type="button"
          :title="t('Channel.More videos per day')"
          :aria-label="t('Channel.More videos per day')"
          :aria-disabled="draft >= MAX_DAILY_VIDEO_LIMIT"
          @click="step(1)"
        >
          <FtIcon
            :icon="['fas', 'plus']"
          />
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  formatSubscriptionDailyVideoLimit,
  MAX_SUBSCRIPTION_DAILY_VIDEO_LIMIT as MAX_DAILY_VIDEO_LIMIT
} from '../../helpers/subscription-channels'

const props = defineProps({
  /** A count, `null` for unlimited, `undefined` for the global setting, or `'mixed'`. */
  limit: {
    type: [Number, String],
    default: undefined
  },
  /** What it offers besides a count */
  choices: {
    /** @type {import('vue').PropType<('global' | 'unlimited')[]>} */
    type: Array,
    required: true
  }
})

const emit = defineEmits(['update'])

const { t } = useI18n()
const id = useId()

const value = computed(() => (
  props.limit === 'mixed' ? 'mixed' : formatSubscriptionDailyVideoLimit(props.limit)
))
const count = computed(() => typeof props.limit === 'number' ? props.limit : null)
// The stepper keeps the last count while another choice is selected.
const draft = defineModel('draft', { type: Number })
watch(count, (newCount) => {
  if (newCount !== null || draft.value === undefined) draft.value = newCount ?? 1
}, { immediate: true })

/** @param {number} change */
function step(change) {
  const next = Math.min(MAX_DAILY_VIDEO_LIMIT, Math.max(1, draft.value + change))
  if (next === draft.value) return
  draft.value = next
  emit('update', String(next))
}
</script>

<style scoped src="../FtSubscriptionPreferences/preferenceChips.css" />
<style scoped src="./FtDailyVideoLimit.css" />
