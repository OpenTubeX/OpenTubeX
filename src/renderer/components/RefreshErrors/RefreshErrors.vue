<template>
  <div
    ref="root"
    class="channelErrors"
    :class="{ hasErrors: rows.length > 0 }"
    tabindex="-1"
  >
    <div class="channelErrorsHeader">
      <FtIcon
        v-if="rows.length > 0"
        class="channelErrorsIcon"
        :icon="['fas', 'triangle-exclamation']"
      />
      <!-- Stays mounted so that screen readers announce the failures when they appear -->
      <p
        class="channelErrorsSummary"
        role="status"
      >
        {{ rows.length > 0 ? summary : '' }}
      </p>
      <template v-if="rows.length > 0">
        <FtButton
          v-if="retryableRows.length > 1"
          class="channelErrorsRetryAll"
          :title="t('Subscriptions.Channel Errors.Retry All')"
          :icon="['fas', 'arrows-rotate']"
          :disabled="refreshing"
          variant="text"
          @click="emit('retry', retryableRows)"
        >
          <template #label>
            <span class="channelErrorsRetryAllLabel">{{ t('Subscriptions.Channel Errors.Retry All') }}</span>
          </template>
        </FtButton>
        <FtIconButton
          :title="t('Subscriptions.Copy Error Details')"
          :icon="['fas', 'copy']"
          theme="base-no-default"
          :size="16"
          :padding="6"
          @click="copyDetails"
        />
        <FtIconButton
          :title="t('Close')"
          :icon="['fas', 'xmark']"
          theme="base-no-default"
          :size="16"
          :padding="6"
          @click="emit('dismiss')"
        />
      </template>
    </div>
    <ul
      v-if="rows.length > 0"
      class="channelErrorList"
    >
      <li
        v-for="(row, index) in shownRows"
        :key="row.id"
        class="channelError"
      >
        <component
          :is="row.link ? 'router-link' : 'span'"
          class="channelLink"
          v-bind="row.link"
        >
          <FtChannelAvatar
            :thumbnail="row.thumbnail"
            :fallback-icon="fallbackIcon"
          />
          <span
            :id="`${idPrefix}-name-${index}`"
            class="channelName"
            dir="auto"
          >{{ row.name }}</span>
        </component>
        <p class="channelErrorReasons">
          {{ row.reasons.join('\n') }}
        </p>
        <div class="channelErrorActions">
          <slot
            v-if="row.unavailable"
            name="unavailable"
            :row="row"
          />
          <FtButton
            v-else
            :id="`${idPrefix}-retry-${index}`"
            :label="row.needsCheck ? t('Platforms.Verify') : t('User Playlists.SinglePlaylistView.Retry')"
            :aria-labelledby="`${idPrefix}-retry-${index} ${idPrefix}-name-${index}`"
            :icon="['fas', row.needsCheck ? 'shield-halved' : 'arrows-rotate']"
            :disabled="refreshing"
            theme="primary"
            variant="tonal"
            @click="emit('retry', [row])"
          />
          <!-- For channels the user keeps on purpose, such as terminated ones that might come back.
               A text button, as the row's decision is the tonal button before it -->
          <FtButton
            v-if="hideable"
            :id="`${idPrefix}-hide-${index}`"
            :label="t('Subscriptions.Channel Errors.Hide Errors')"
            :aria-labelledby="`${idPrefix}-hide-${index} ${idPrefix}-name-${index}`"
            :icon="['fas', 'eye-slash']"
            theme="primary"
            variant="text"
            @click="emit('hide', row)"
          />
        </div>
      </li>
    </ul>
    <FtButton
      v-if="rows.length > COLLAPSED_ROW_COUNT"
      class="channelErrorsToggle"
      :label="expanded ? t('Subscriptions.Channel Errors.Show Fewer') : t('Subscriptions.Channel Errors.Show All')"
      :icon="['fas', expanded ? 'angle-up' : 'angle-down']"
      :aria-expanded="expanded"
      variant="text"
      @click="expanded = !expanded"
    />
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../FtButton/FtButton.vue'
import FtChannelAvatar from '../FtChannelAvatar/FtChannelAvatar.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'

import { copyToClipboard } from '../../helpers/utils'

const COLLAPSED_ROW_COUNT = 3

/** Lists above a feed which of its channels failed to refresh. The `unavailable` slot has the action for those that do not exist anymore. */
const props = defineProps({
  /** @type {import('vue').PropType<import('../../helpers/followedFeedErrorRows').RefreshErrorRow[]>} */
  rows: {
    type: Array,
    required: true
  },
  summary: {
    type: String,
    required: true
  },
  refreshing: {
    type: Boolean,
    required: true
  },
  /** Stands in for missing avatars */
  fallbackIcon: {
    type: Array,
    default: undefined
  },
  /** Whether the user can stop seeing the errors of a channel */
  hideable: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['retry', 'hide', 'dismiss'])

const { t } = useI18n()
const root = useTemplateRef('root')
const expanded = ref(false)
// The row actions are named by their visible label followed by the channel name, so speech input users can say the label in any language
const idPrefix = `channel-errors-${useId().replaceAll(':', '')}`

// Channels that do not exist anymore need the user's decision instead
const retryableRows = computed(() => props.rows.filter(row => !row.unavailable))

const shownRows = computed(() => expanded.value ? props.rows : props.rows.slice(0, COLLAPSED_ROW_COUNT))

function copyDetails() {
  copyToClipboard(props.rows.map(row => row.trace).join('\n'))
}

// Keep the focus in the box when the focused row or the whole box goes away
watch(() => props.rows.map(row => row.id).join(), async () => {
  if (!root.value?.contains(document.activeElement)) return
  await nextTick()
  if (document.activeElement === null || document.activeElement === document.body) {
    root.value?.focus({ preventScroll: true })
  }
})
</script>

<style scoped src="./RefreshErrors.css" />
