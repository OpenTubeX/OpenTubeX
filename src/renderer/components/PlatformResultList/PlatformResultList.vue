<template>
  <!-- Categories have portrait box art, so they get portrait columns -->
  <FtAutoGrid
    :appear="appear"
    :grid="categories || layout === 'grid'"
    :youtube-style-shorts="categories"
    :item-count="results.length"
    :item-keys="keys"
  >
    <template
      v-for="(result, index) in results"
      :key="keys[index]"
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
      <FtListPlatformPlaylist
        v-else
        :playlist="result.playlist"
        :layout="layout"
      />
    </template>
  </FtAutoGrid>
</template>

<script setup>
import { computed } from 'vue'

import FtAutoGrid from '../FtAutoGrid/FtAutoGrid.vue'
import FtLazyListFeedItem from '../FtListFeedItem/FtLazyListFeedItem.vue'
import FtListPlatformCategory from '../FtListPlatformCategory/FtListPlatformCategory.vue'
import FtListPlatformChannel from '../FtListPlatformChannel/FtListPlatformChannel.vue'
import FtListPlatformPlaylist from '../FtListPlatformPlaylist/FtListPlatformPlaylist.vue'

import { useListType } from '../../composables/useListType'
import { useFeedFirstScreenItemCount } from '../FtListFeedItem/feedFirstScreen'

const props = defineProps({
  /** Animate the items the list mounts with, for lists that remount per tab or page */
  appear: {
    type: Boolean,
    default: false
  },
  /** @type {import('vue').PropType<import('../../../platforms/types').PlatformResult[]>} */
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
  }
})

// Full width is a single-column grid, so its items render as grid cards.
const listType = useListType()
const layout = computed(() => listType.value === 'list' ? 'list' : 'grid')
const getFirstScreenItemCount = useFeedFirstScreenItemCount(() => layout.value)
const categories = computed(() => props.results.length > 0 && props.results.every(result => result.kind === 'category'))
// Pages can repeat an item that moved between their requests
const keys = computed(() => props.results.map((result, index) => {
  const value = result.kind === 'item'
    ? result.item
    : result.kind === 'channel' ? result.channel : result.kind === 'category' ? result.category : result.playlist
  return `${index}:${result.kind}:${value.platform}:${value.id}`
}))
</script>
