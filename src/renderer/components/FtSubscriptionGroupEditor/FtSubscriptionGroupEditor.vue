<template>
  <FtGroupEditor
    :group="group"
    :initial-item-ids="group?.channelIds ?? initialChannelIds"
    :items="channels"
    :name-placeholder="t('Tab Organizer.Icon Labels.Music')"
    :search-label="t('Channels.Search bar placeholder')"
    :load-more-label="t('Channels.Load More Channels')"
    :empty-message="t('Channels.Empty')"
    :empty-icon="['fas', 'users']"
    :delete-prompt="group === null ? '' : t('Subscription Groups.Delete Prompt', { groupName: group.name })"
    :save-group="save"
    :delete-group="remove"
    @close="emit('close')"
  >
    <template #options>
      <FtToggleSwitch
        class="showInAllToggle"
        :label="t('Subscription Groups.Show Channels in All')"
        :tooltip="t('Subscription Groups.Show Channels in All Description')"
        :default-value="showInAll"
        compact
        @change="showInAll = $event"
      />
    </template>
    <template #picker="{ items, isSelected, toggle }">
      <FtFlexBox class="channelPicker">
        <FtChannelBubble
          v-for="channel in items"
          :key="channel.id"
          :channel-id="channel.id"
          :channel-name="channel.name"
          :channel-thumbnail="channel.thumbnail"
          :channel-handle="channel.handle"
          :fallback-icon="channel.fallbackIcon"
          :platform-name="channel.platformName"
          :platform-icon="channel.platformIcon"
          selectable
          :selected="isSelected(channel.id)"
          @change="toggle(channel.id)"
        />
      </FtFlexBox>
    </template>
  </FtGroupEditor>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtChannelBubble from '../FtChannelBubble/FtChannelBubble.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtGroupEditor from '../FtGroupEditor/FtGroupEditor.vue'
import FtToggleSwitch from '../FtToggleSwitch/FtToggleSwitch.vue'

import store from '../../store/index'

import { findPlatformMetadata, getPlatformChannelKey, PLATFORM_ICONS } from '../../../platforms/routes'
import { youtubeImageUrlToInvidious } from '../../helpers/api/invidious'
import { getFollowedChannels } from '../../helpers/platformFeed'
import { getRssFeedKey } from '../../helpers/rssFeeds'
import { supportsYtDlp } from '../../helpers/ytDlpCapabilities'

const props = defineProps({
  /** The group to edit, or `null` to create one */
  group: {
    type: Object,
    default: null
  },
  /** Channels a new group starts with */
  initialChannelIds: {
    type: Array,
    default: () => []
  }
})

const emit = defineEmits(['close', 'created'])

const { locale, t } = useI18n()

const showInAll = ref(props.group?.showInAll !== false)

const channels = computed(() => {
  const instanceUrl = store.getters.getBackendPreference === 'invidious'
    ? store.getters.getCurrentInvidiousInstanceUrl
    : null
  const collator = new Intl.Collator([locale.value, 'en'], { sensitivity: 'base', numeric: true })

  // Groups can hold any channel of the profiles that share subscriptions, and
  // everything followed on other platforms
  const subscriptions = store.getters.getSubscriptionRootProfile.subscriptions
    .map(({ id, name, thumbnail, handle }) => ({
      id,
      name: name ?? id,
      handle: handle ?? null,
      searchText: handle ? `${name ?? id}\n${handle}` : name ?? id,
      thumbnail: instanceUrl === null ? thumbnail : youtubeImageUrlToInvidious(thumbnail, instanceUrl)
    }))
  const followed = getFollowedChannels().map(channel => ({
    id: getPlatformChannelKey(channel),
    name: channel.name,
    handle: null,
    searchText: channel.name,
    thumbnail: channel.avatar ?? null,
    platformName: findPlatformMetadata(channel.platform)?.name ?? channel.platform,
    platformIcon: PLATFORM_ICONS[channel.platform] ?? ['fas', 'globe']
  }))
  const rssFeeds = supportsYtDlp && store.getters.getEnableRssFeeds ? store.getters.getFollowedRssFeeds : []
  const feeds = rssFeeds.map(feed => ({
    id: getRssFeedKey(feed.url),
    name: feed.title || feed.url,
    handle: null,
    searchText: `${feed.title}\n${feed.url}`,
    thumbnail: feed.avatar ?? null,
    fallbackIcon: ['fas', 'rss'],
    platformName: t('Subscriptions.RSS Feeds.Tab'),
    platformIcon: ['fas', 'rss']
  }))
  return [...subscriptions, ...followed, ...feeds]
    .sort((a, b) => collator.compare(a.name, b.name))
})

/** @param {{ name: string, icon?: import('../../helpers/groups').GroupIcon, itemIds: string[], addedIds: string[], removedIds: string[] }} fields */
async function save({ itemIds, addedIds, removedIds, ...fields }) {
  const group = {
    ...fields,
    channelIds: itemIds,
    ...(showInAll.value ? {} : { showInAll: false })
  }
  if (props.group !== null) {
    return store.dispatch('saveSubscriptionGroup', { group: { id: props.group.id, ...group }, addedIds, removedIds })
  }
  const id = await store.dispatch('createSubscriptionGroup', group)
  if (id === null) return false
  emit('created', id)
  return true
}

function remove() {
  return store.dispatch('deleteSubscriptionGroup', props.group.id)
}
</script>

<style scoped>
.channelPicker {
  align-content: flex-start;
}

.showInAllToggle {
  justify-content: center;
}

.showInAllToggle :deep(.switch-label) {
  inline-size: auto;
}
</style>
