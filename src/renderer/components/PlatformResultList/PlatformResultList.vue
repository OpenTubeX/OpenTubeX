<template>
  <!-- Categories have portrait box art, so they get portrait columns -->
  <FtAutoGrid
    appear
    :grid="categories || layout === 'grid'"
    :youtube-style-shorts="categories"
    :item-count="shownResults.length"
    :item-keys="keys"
  >
    <FtBlockedItem
      v-for="({ result, revealKey, blocked }, index) in shownResults"
      :key="keys[index]"
      :blocked="blocked"
      :reveal-key="revealKey"
    >
      <FtLazyListFeedItem
        v-if="result.kind === 'item'"
        :item-key="keys[index]"
        :first-screen="index < getFirstScreenItemCount()"
        :data="result.item"
        :layout="layout"
        :avatar="channel && (!result.item.channelId || result.item.channelId === channel.id) ? channel.avatar ?? null : null"
        :seen-actions="false"
        :show-category="showCategories"
        :can-hide-video="useVideosHidden"
      />
      <FtListPlatformChannel
        v-else-if="result.kind === 'channel'"
        :channel="result.channel"
        :layout="layout"
      />
      <FtListPlatformCategory
        v-else-if="result.kind === 'category'"
        :category="result.category"
      />
      <!-- Applies the block lists on its own -->
      <FtListLazyWrapper
        v-else-if="result.kind === 'youtube'"
        appearance="result"
        :data="result.data"
        :data-feed-item-key="keys[index]"
        :first-screen="index < getFirstScreenItemCount()"
        :layout="layout"
        :hide-forbidden-titles="hideForbiddenTitles"
      />
      <FtListPodcast
        v-else-if="result.kind === 'podcast'"
        :podcast="result.podcast"
        :layout="layout"
      />
      <FtListPlatformPlaylist
        v-else
        :playlist="result.playlist"
        :layout="layout"
      />
    </FtBlockedItem>
  </FtAutoGrid>
</template>

<script setup>
import { computed } from 'vue'

import FtAutoGrid from '../FtAutoGrid/FtAutoGrid.vue'
import FtBlockedItem from '../FtBlockedItem/FtBlockedItem.vue'
import FtLazyListFeedItem from '../FtListFeedItem/FtLazyListFeedItem.vue'
import FtListLazyWrapper from '../FtListLazyWrapper/FtListLazyWrapper.vue'
import FtListPlatformCategory from '../FtListPlatformCategory/FtListPlatformCategory.vue'
import FtListPlatformChannel from '../FtListPlatformChannel/FtListPlatformChannel.vue'
import FtListPlatformPlaylist from '../FtListPlatformPlaylist/FtListPlatformPlaylist.vue'
import FtListPodcast from '../FtListPodcast/FtListPodcast.vue'

import { platformResultKey } from '../../../platforms/results'
import { getPlatformChannelKey } from '../../../platforms/routes'
import { getHiddenPlatformChannelName } from '../../helpers/hiddenPlatformChannels'
import { useFeedItemLayout } from '../FtListFeedItem/feedFirstScreen'
import { containsForbiddenText } from '../../helpers/blockedItems'
import { getExternalMediaHistoryId, isExternalMediaHidden } from '../../helpers/externalMediaHistory'
import store from '../../store/index'

const props = defineProps({
  /** @type {import('vue').PropType<import('../../../platforms/types').MixedSearchResult[]>} */
  results: {
    type: Array,
    required: true
  },
  /**
   * The channel whose page lists the items. Its avatar shows beside its own
   * items, while reposts of other channels show theirs.
   * @type {import('vue').PropType<import('../../../platforms/types').PlatformChannel | null>}
   */
  channel: {
    type: Object,
    default: null
  },
  /** Whether live streams show their category, which a category's own page leaves out */
  showCategories: {
    type: Boolean,
    default: true
  },
  /** Like YouTube's lists, whether the forbidden text of the block list hides results. Playlists keep theirs. */
  hideForbiddenTitles: {
    type: Boolean,
    default: true
  }
})

const { layout, getFirstScreenItemCount } = useFeedItemLayout()
const categories = computed(() => props.results.length > 0 && props.results.every(result => result.kind === 'category'))

/** Like on YouTube, a channel's own page and playlists still list hidden videos */
const useVideosHidden = computed(() => props.channel === null && props.hideForbiddenTitles)

/**
 * The texts that a result's title or channel contains when the block list hides it
 * @param {import('../../../platforms/types').MixedSearchResult} result
 * @returns {(string | undefined)[]}
 */
function resultTexts(result) {
  switch (result.kind) {
    case 'item': return [result.item.title, result.item.author]
    case 'playlist': return [result.playlist.title, result.playlist.author]
    case 'channel': return [result.channel.name]
    case 'category': return [result.category.name]
    case 'podcast': return [result.podcast.title, result.podcast.author]
    default: return []
  }
}

/**
 * The channels a result is or belongs to, like a live stream's collaborators
 * @param {import('../../../platforms/types').MixedSearchResult} result
 * @returns {{ platform: string, id: string }[]}
 */
function resultChannels(result) {
  switch (result.kind) {
    case 'item': return [
      { platform: result.item.platform, id: result.item.channelId },
      ...(result.item.collaborators ?? []).map(({ id }) => ({ platform: result.item.platform, id }))
    ]
    case 'playlist': return [{ platform: result.playlist.platform, id: result.playlist.channelId }]
    case 'channel': return [result.channel]
    default: return []
  }
}

/** The results, without those the block lists hide, or with them blurred */
const shownResults = computed(() => {
  const forbiddenTitles = props.hideForbiddenTitles ? store.getters.getActiveForbiddenTitles : []
  // Like on YouTube, a channel's own page still lists what it uploaded
  const hiddenChannels = store.getters.getActiveChannelsHiddenNames
  const hiddenVideoIds = store.getters.getActiveVideosHiddenIds
  const ownChannel = props.channel ? getPlatformChannelKey(props.channel) : null
  const blur = store.getters.getBlurBlockedItemsActive
  return props.results.flatMap(result => {
    const channels = hiddenChannels.size > 0 ? resultChannels(result) : []
    // Also when it streamed with a hidden collaborator. Items there can leave out their channel.
    const ownResult = ownChannel !== null && channels.length > 0 &&
      (!channels[0].id || getPlatformChannelKey(channels[0]) === ownChannel)
    const blocked = containsForbiddenText(resultTexts(result), forbiddenTitles) ||
      (useVideosHidden.value && result.kind === 'item' && isExternalMediaHidden(result.item, hiddenVideoIds)) || (!ownResult &&
      channels.some(channel => !!channel.id && hiddenChannels.has(getHiddenPlatformChannelName(channel))))
    if (blocked && !blur) return []
    const id = platformResultKey(result)
    // Showing a hidden video forgets its reveal by the ID it was hidden with
    const revealKey = (blocked && result.kind === 'item' ? getExternalMediaHistoryId(result.item.url) : null) ?? id
    return [{ result, id, revealKey, blocked }]
  })
})
// Lists that don't leave out the repeats of later pages can have items twice
const keys = computed(() => shownResults.value.map(({ id }, index) => `${index}:${id}`))
</script>
