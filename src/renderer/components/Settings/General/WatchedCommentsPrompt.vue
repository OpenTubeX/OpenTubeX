<template>
  <FtPrompt
    :label="t('Settings.General Settings.Watched Comments')"
    theme="readable-width"
    fixed-layout
    @click="emit('close')"
  >
    <ul
      v-if="threads.length > 0"
      class="watchedComments"
    >
      <li
        v-for="thread in threads"
        :key="`${thread.videoId}/${thread.threadId}/${thread.channelId}`"
        class="notificationRow"
      >
        <component
          :is="opensTabs ? RouterLink : 'button'"
          :type="opensTabs ? null : 'button'"
          :to="opensTabs ? getWatchedCommentTarget(thread) : null"
          :data-tab-title="opensTabs ? thread.videoTitle || undefined : null"
          class="notificationEntry"
          @click.capture="open(thread, $event)"
        >
          <span
            v-if="showThumbnails"
            class="notificationThumbnail"
          >
            <FtIcon
              v-if="isPostWatchedComment(thread)"
              class="watchedCommentPostIcon"
              :icon="NOTIFICATION_KIND_ICONS.post"
              aria-hidden="true"
            />
            <FtRetryImage
              v-else
              :src="thumbnailUrl(thread.videoId)"
              :class="{ blur: blurThumbnails }"
              loading="lazy"
              alt=""
            />
          </span>
          <span class="notificationText">
            <strong
              v-if="!isOwnWatchedComment(thread) && thread.handle"
              dir="auto"
            >{{ thread.handle }}</strong>
            <span
              class="notificationBody watchedCommentBody"
              dir="auto"
            >{{ thread.text || t('Settings.General Settings.Your Comment') }}</span>
            <span
              v-if="thread.videoTitle"
              class="watchedCommentVideo"
              dir="auto"
            >{{ thread.videoTitle }}</span>
            <time
              :datetime="new Date(thread.postedAt).toISOString()"
              :title="formatFullDate(thread.postedAt)"
            >{{ getRelativeTimeFromDate(thread.postedAt, true, true, now) }}</time>
          </span>
        </component>
        <button
          type="button"
          class="entryAction"
          :aria-label="t('Settings.General Settings.Stop Watching')"
          :title="t('Settings.General Settings.Stop Watching')"
          @click="stopWatching(thread)"
        >
          <FtIcon
            :icon="['fas', 'bell-slash']"
            aria-hidden="true"
          />
        </button>
      </li>
    </ul>
    <FtStatusMessage
      v-else-if="loaded"
      tone="neutral"
      :icon="['fas', 'comment']"
      :message="t('Settings.General Settings.No Watched Comments')"
    />

    <template #footer>
      <FtFlexBox>
        <FtButton
          :label="t('Close')"
          :icon="['fas', 'xmark']"
          @click="emit('close')"
        />
      </FtFlexBox>
    </template>
  </FtPrompt>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import FtButton from '../../FtButton/FtButton.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtPrompt from '../../FtPrompt/FtPrompt.vue'
import FtRetryImage from '../../FtRetryImage.vue'
import FtStatusMessage from '../../FtStatusMessage/FtStatusMessage.vue'

import store from '../../../store/index'
import { getWatchedComments, unwatchComment, watchedComments } from '../../../helpers/commentReplyNotifications'
import { formatDateTime } from '../../../helpers/dateFormat'
import { NOTIFICATION_KIND_ICONS } from '../../../helpers/notificationHistory'
import { getMediumVideoThumbnailUrl, getRelativeTimeFromDate, openInternalPath } from '../../../helpers/utils'
import { getWatchedCommentTarget, isOwnWatchedComment, isPostWatchedComment } from '../../../../commentReplyTracking.js'

const emit = defineEmits(['close'])
const { locale, t } = useI18n()

// The desktop app opens middle clicks on internal links in background tabs,
// which leave this list open.
const opensTabs = !!process.env.IS_ELECTRON

const loaded = ref(false)
const now = Date.now()

// Listed by when they were watched, which each shows, rather than by activity.
const threads = computed(() => watchedComments.value.toSorted((left, right) => right.postedAt - left.postedAt))
const showThumbnails = computed(() => store.getters.getThumbnailPreference !== 'hidden')
const blurThumbnails = computed(() => store.getters.getBlurThumbnails)

/** @param {number} timestamp */
function formatFullDate(timestamp) {
  return formatDateTime(
    timestamp,
    locale.value,
    store.getters.getDateFormat,
    { year: 'numeric', month: 'numeric', day: 'numeric' },
    { hour: 'numeric', minute: 'numeric', second: 'numeric' },
    store.getters.getTimeFormat
  )
}

onMounted(async () => {
  try {
    await getWatchedComments()
  } catch (error) {
    console.error('Failed to list the watched comments', error)
  }
  loaded.value = true
})

/** @param {string} videoId */
function thumbnailUrl(videoId) {
  return getMediumVideoThumbnailUrl(videoId, store.getters) ?? ''
}

/** @param {import('../../../../commentReplyTracking.js').TrackedCommentThread} thread */
function stopWatching(thread) {
  // Saved on this device, so this fails only when storage does.
  unwatchComment(thread).catch(error => console.error('Failed to stop watching a comment', error))
}

/**
 * Opens Ctrl or Cmd clicks in a new tab here, not through the app's link
 * shortcuts, so they close the settings window like plain clicks. Middle
 * clicks go through those shortcuts and leave the list open.
 * @param {import('../../../../commentReplyTracking.js').TrackedCommentThread} thread
 * @param {MouseEvent} event
 */
function open(thread, event) {
  event.preventDefault()
  const ctrlOrCmdPressed = process.platform === 'darwin' ? event.metaKey : event.ctrlKey
  const opensElsewhere = opensTabs && ctrlOrCmdPressed && !event.altKey
  const doCreateNewWindow = opensElsewhere && event.shiftKey
  const doCreateNewTab = opensElsewhere && !event.shiftKey
  const makeActive = !doCreateNewTab || !store.getters.getOpenNewTabsInBackground
  // A new window or background tab leaves this one's settings open.
  if (!doCreateNewWindow && makeActive) {
    emit('close')
    store.dispatch('hideSettingsWindow')
  }
  openInternalPath({
    ...getWatchedCommentTarget(thread),
    title: thread.videoTitle || undefined,
    doCreateNewWindow,
    doCreateNewTab,
    makeActive,
    morphFrom: event.currentTarget
  })
}
</script>

<style scoped src="../../FtNotificationCenter/notificationRow.css" />

<style scoped>
.watchedComments {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.notificationEntry:focus-visible {
  outline: 2px solid var(--primary-color);
  outline-offset: -2px;
}

.notificationThumbnail:has(.watchedCommentPostIcon) {
  display: grid;
  place-items: center;
}

.watchedCommentPostIcon {
  font-size: 1.5em;
  opacity: 0.7;
}

.watchedCommentBody {
  white-space: pre-line;
}

.watchedCommentVideo {
  overflow: hidden;
  color: var(--secondary-text-color);
  font-size: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Like the row's other secondary text */
.notificationRow:is(:hover, :has(.notificationEntry:focus-visible)) .watchedCommentVideo {
  color: inherit;
}
</style>
