<template>
  <div
    v-if="extraAction || saving.canSave.value"
    class="notificationVideoActions"
    :class="{ onThumbnail }"
  >
    <FtActionIconButton
      v-if="extraAction"
      class="videoAction"
      :title="extraAction.label"
      :icon="extraAction.icon"
      :disabled="pendingActions.has('extra')"
      :padding="5"
      :size="14"
      @click="run('extra', extraAction.run)"
    />
    <FtIconButton
      v-if="saving.canSave.value"
      class="videoAction addToPlaylistAction"
      :title="sharedVideoCardLabels.addToPlaylist"
      :icon="saving.addToPlaylistIcon.value"
      :padding="5"
      :size="14"
      force-dropdown
      dropdown-portal
      dropdown-position-x="left"
    >
      <FtAddToPlaylistDropdown
        :video-data="{ videoId: historyId, title: entry.body, thumbnail: entry.thumbnail }"
        :load-video-data="loadEntry"
      />
    </FtIconButton>
    <FtActionIconButton
      v-if="saving.quickBookmarkEnabled.value"
      class="videoAction"
      :title="saving.quickBookmarkLabel.value"
      :icon="saving.quickBookmarkIcon.value"
      :class="{ bookmarked: saving.isQuickBookmarked.value }"
      :theme="saving.isQuickBookmarked.value ? 'base favorite' : 'base'"
      :disabled="pendingActions.has('bookmark')"
      :padding="5"
      :size="14"
      @click="run('bookmark', saving.toggleQuickBookmark)"
    />
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'

import FtAddToPlaylistDropdown from '../FtAddToPlaylistDropdown/FtAddToPlaylistDropdown.vue'
import FtActionIconButton from '../FtIconButton/FtActionIconButton.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import { useMediaPlaylistSaving } from '../../composables/useMediaPlaylistSaving'
import store from '../../store/index'

import { getNotificationHistoryId, getNotificationTabTitle, notificationThumbnailsAllowed } from '../../helpers/notificationHistory'
import { sharedVideoCardLabels } from '../../helpers/sharedLabels'
import { openInternalPath } from '../../helpers/utils'
import { queueSwipeAction } from '../../helpers/videoSwipeActions'
import { getVideoLinkMenuItems, loadLinkPlaylistEntry, markLinkAsWatched } from '../../helpers/youtube-link-context-menu'

/** The buttons of video cards' thumbnails, for a notification about a video or feed item. */
const props = defineProps({
  /** @type {import('vue').PropType<import('../../../notificationHistory').NotificationHistoryEntry>} */
  entry: { type: Object, required: true },
  onThumbnail: { type: Boolean, required: true }
})
const emit = defineEmits(['opened-in-tab'])
const { locale, t } = useI18n()

const historyId = computed(() => getNotificationHistoryId(props.entry))
const link = computed(() => {
  const { kind, query = {} } = props.entry
  const title = getNotificationTabTitle(props.entry) ?? ''
  return kind === 'feed-item' ? { externalUrl: query.url, title, query } : { videoId: historyId.value, title, query }
})

// Notifications only have the title, so the rest loads once an action needs it.
const loadEntry = () => loadLinkPlaylistEntry(link.value, t)
const saving = useMediaPlaylistSaving(
  () => ({ videoId: historyId.value }),
  () => notificationThumbnailsAllowed() ? props.entry.thumbnail ?? null : null,
  loadEntry
)

/** @param {string} actionId a value of the `extraThumbnailAction` setting */
function findMenuItem(actionId) {
  return getVideoLinkMenuItems(link.value, { t, locale })
    .flatMap(item => item.submenu ? [item, ...item.submenu] : item)
    .find(item => item.actionId === actionId)
}

const extraAction = computed(() => {
  const actionId = store.getters.getExtraThumbnailAction
  // The notification has its own button that marks it read.
  if (actionId === '' || actionId === 'markAsSeen') return null
  switch (actionId) {
    case 'markAsFullySeen':
      return { label: t('Video.Mark As Fully Watched'), icon: ['fas', 'flag-checkered'], run: () => markLinkAsWatched(link.value, t, true) }
    case 'playNext':
    case 'addToQueue':
      return queueSwipeAction(actionId, [{ videoId: historyId.value, title: link.value.title }], store.getters.getWatchQueue, {
        t, commit: store.commit, add: playNext => findMenuItem(playNext ? 'playNext' : 'addToQueue').run()
      })
    case 'openBackgroundTab':
      return store.getters.getTabsEnabled
        ? { label: t('Context Menu.Open in a Background Tab'), icon: ['fas', 'clone'], run: openInBackgroundTab }
        : null
    default:
      return findMenuItem(actionId) ?? null
  }
})

function openInBackgroundTab() {
  const { path, query } = props.entry
  openInternalPath({ path, query, title: link.value.title || undefined, doCreateNewTab: true, makeActive: false })
  emit('opened-in-tab')
}

/** The actions whose details are loading, which a second click must not repeat. */
const pendingActions = reactive(new Set())

/**
 * @param {string} name
 * @param {() => unknown} action
 */
async function run(name, action) {
  pendingActions.add(name)
  try {
    await action()
  } finally {
    pendingActions.delete(name)
  }
}
</script>

<style scoped src="./FtNotificationVideoActions.css" />
