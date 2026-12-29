<template>
  <div>
    <div
      v-for="(shelf, index) in filteredShelves"
      :key="index"
      class="shelfContainer"
    >
      <details
        open
      >
        <summary
          class="shelfTitle"
        >
          <bdi>
            {{ shelf.title }}
          </bdi>
          <span
            v-if="shelf.playlistId"
            class="playAllSpan"
          >
            <router-link
              class="playAllLink"
              :data-tab-title="shelf.title"
              :to="{
                path: `/playlist/${shelf.playlistId}`
              }"
            >
              <FtIcon
                class="thumbnail"
                :icon="['fas', 'list']"
              />
              {{ $t('Channel.Home.View Playlist') }}
            </router-link>
          </span>
          <hr class="shelfUnderline">
        </summary>
        <p
          v-if="shelf.subtitle"
          class="shelfSubtitle"
          dir="auto"
        >
          {{ shelf.subtitle }}
        </p>
        <FtElementList
          :data="shelf.content"
          :use-channels-hidden-preference="false"
          :display="shelf.isCommunity ? 'list' : ''"
          :youtube-style-shorts="shelf.isShorts && useCustomShortsPlayer"
          :render-all-items-lazily="index > 2"
        />
      </details>
    </div>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed } from 'vue'
import FtElementList from '../FtElementList/FtElementList.vue'
import store from '../../store/index'
import { isVideoHiddenByPreferences } from '../../helpers/subscriptionFilters'

const props = defineProps({
  shelves: {
    type: Array,
    default: () => []
  }
})

/** @type {import('vue').ComputedRef<boolean>} */
const useCustomShortsPlayer = computed(() => store.getters.getUseCustomShortsPlayer)

/** @type {import('vue').ComputedRef<bool>} */
const hideFeaturedChannels = computed(() => {
  return store.getters.getHideFeaturedChannels
})

const filteredShelves = computed(() => {
  let shelves = props.shelves
  if (hideFeaturedChannels.value) {
    shelves = shelves.filter(shelf => shelf.content[0].type !== 'channel')
  }

  // Members-only shelves disappear when none of their videos are shown
  const membersOnlyChannelIds = store.getters.getMembersOnlyChannelIdSet
  return shelves.filter(shelf => shelf.content.some(item => !isVideoHiddenByPreferences(item, { membersOnlyChannelIds })))
})
</script>

<style scoped src="./ChannelHome.css" />
