<template>
  <div
    class="feedRow"
    :class="{ hasError, selected }"
  >
    <FtCheckboxList
      class="feedCheckbox"
      :model-value="selected ? ['selected'] : []"
      :labels="[t('Subscriptions.RSS Feeds.Select Feed', { feed: name })]"
      :values="['selected']"
      @update:model-value="emit('select', $event.length > 0)"
    />
    <FtLoader
      v-if="retrying"
      class="feedIcon"
      inline
      :label="t('Subscriptions.RSS Feeds.Reloading Feed', { feed: name })"
      :tab-loading-indicator="false"
    />
    <FtIcon
      v-else-if="hasError"
      class="feedIcon"
      :icon="['fas', 'circle-exclamation']"
      aria-hidden="true"
    />
    <FtRetryImage
      v-else-if="avatar"
      class="feedIcon feedAvatar"
      :src="avatar"
      :fallback-icon="['fas', 'rss']"
      alt=""
    />
    <FtIcon
      v-else
      class="feedIcon"
      :icon="['fas', 'rss']"
      aria-hidden="true"
    />
    <div class="feedText">
      <input
        v-if="renaming"
        ref="nameInput"
        v-model="newName"
        class="feedNameInput"
        type="text"
        dir="auto"
        maxlength="200"
        :aria-label="t('Subscriptions.RSS Feeds.Feed Name')"
        data-settings-escape-scope
        @blur="finishRename(false)"
        @keydown="handleRenameKeydown"
      >
      <button
        v-else
        ref="renameButton"
        type="button"
        class="feedTitleButton"
        :aria-label="t('Subscriptions.RSS Feeds.Rename Feed', { feed: name })"
        :title="t('Subscriptions.RSS Feeds.Rename Feed', { feed: name })"
        @click="startRename"
      >
        <bdi class="feedTitle">{{ name }}</bdi>
        <FtIcon
          :icon="['fas', 'pen-to-square']"
          aria-hidden="true"
        />
      </button>
      <span class="feedUrl">{{ url }}</span>
      <span
        v-if="lastItem !== null"
        class="feedLastItem"
      >
        {{ t('Subscriptions.RSS Feeds.Latest Item', { time: getRelativeTimeFromDate(lastItem, true) }) }}
      </span>
    </div>
    <FtIconButton
      v-if="hasError"
      :title="t('Subscriptions.RSS Feeds.Retry Feed', { feed: name })"
      :icon="['fas', 'arrows-rotate']"
      theme="base-no-default"
      :size="16"
      :padding="8"
      :disabled="retrying"
      @click="emit('retry')"
    />
    <FtIconButton
      v-if="showBell"
      class="feedBell"
      :class="{ on: notifications }"
      :title="t('Subscriptions.RSS Feeds.Notify About New Items', { feed: name })"
      :icon="['fas', notifications ? 'bell' : 'bell-slash']"
      :aria-pressed="notifications"
      theme="base-no-default"
      :size="16"
      :padding="8"
      @click="emit('toggle-notifications', !notifications)"
    />
    <FtIconButton
      class="removeFeed"
      :title="t('Subscriptions.RSS Feeds.Remove Feed', { feed: name })"
      :icon="['fas', 'trash']"
      theme="base-no-default"
      :size="16"
      :padding="8"
      @click="emit('remove')"
    />
    <!-- Named by the feed and its own hint, as grips are otherwise alike -->
    <button
      v-if="reorderable"
      type="button"
      class="feedGrip"
      :aria-label="`${name}: ${t('User Playlists.Reorder Hint')}`"
      :title="t('User Playlists.Reorder Hint')"
      aria-keyshortcuts="ArrowUp ArrowDown Home End"
      @keydown="emit('move-key', $event)"
    >
      <FtIcon
        :icon="['fas', 'grip']"
        aria-hidden="true"
      />
    </button>
  </div>
</template>

<script setup>
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'

import FtCheckboxList from '../../FtCheckboxList/FtCheckboxList.vue'
import FtIconButton from '../../FtIconButton/FtIconButton.vue'
import FtLoader from '../../FtLoader/FtLoader.vue'
import FtRetryImage from '../../FtRetryImage.vue'

import { getRelativeTimeFromDate } from '../../../helpers/utils'

// Rows take plain values rather than the feed, so that saving the feeds, which
// replaces every feed object, or selecting one feed only renders the changed rows.
const props = defineProps({
  url: {
    type: String,
    required: true
  },
  title: {
    type: String,
    default: ''
  },
  avatar: {
    type: String,
    default: ''
  },
  /** When the feed last published an item */
  lastItem: {
    type: Number,
    default: null
  },
  selected: {
    type: Boolean,
    default: false
  },
  hasError: {
    type: Boolean,
    default: false
  },
  retrying: {
    type: Boolean,
    default: false
  },
  reorderable: {
    type: Boolean,
    default: false
  },
  /** Whether the app shows notifications, which the bell turns on for the feed */
  showBell: {
    type: Boolean,
    default: false
  },
  notifications: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['select', 'retry', 'remove', 'rename', 'move-key', 'toggle-notifications'])

const { t } = useI18n()

const name = computed(() => props.title || props.url)

const renaming = ref(false)
const newName = ref('')
const nameInput = useTemplateRef('nameInput')
const renameButton = useTemplateRef('renameButton')

async function startRename() {
  newName.value = name.value
  renaming.value = true
  await nextTick()
  nameInput.value?.focus()
  nameInput.value?.select()
}

/**
 * @param {boolean} keepFocus
 */
async function stopRename(keepFocus) {
  renaming.value = false
  if (!keepFocus) return
  await nextTick()
  renameButton.value?.focus()
}

/**
 * @param {boolean} keepFocus
 */
function finishRename(keepFocus) {
  if (!renaming.value) return
  const value = newName.value.trim()
  stopRename(keepFocus)
  // Like renaming a tab group, an empty name keeps the old one
  if (value !== '' && value !== name.value) emit('rename', value)
}

/**
 * @param {KeyboardEvent} event
 */
function handleRenameKeydown(event) {
  // An IME confirms or cancels its composition with Enter and Escape
  if (event.isComposing) return
  if (event.key === 'Enter') {
    event.preventDefault()
    finishRename(true)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    stopRename(true)
  }
}
</script>

<style scoped src="./RssFeedRow.css" />
