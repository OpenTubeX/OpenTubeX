<template>
  <!-- Like the channels of other platforms, but podcasts have no page in the app -->
  <div
    class="ft-list-channel ft-list-item"
    :class="{ list: layout === 'list', grid: layout !== 'list' }"
  >
    <div class="channelThumbnail">
      <FtRetryImage
        :fallback-icon="['fas', 'podcast']"
        :src="podcast.artwork ?? ''"
        class="channelImage"
        alt=""
      />
    </div>
    <div class="infoAndSubscribe">
      <div class="info">
        <h3
          class="h3Title title"
          dir="auto"
        >
          {{ podcast.title }}
        </h3>
        <div
          ref="metadataLine"
          class="infoLine"
          :class="{ metadataWrapped }"
        >
          <span class="platformName">
            <FtIcon
              :icon="['fas', 'podcast']"
              aria-hidden="true"
            />
            {{ t('Channel.Podcasts.Podcasts') }}
          </span>
          <bdi
            v-if="podcast.author"
            class="hasMetadataSeparator"
          >{{ podcast.author }}</bdi>
        </div>
      </div>
      <FtButton
        :label="followed ? t('Subscriptions.Platforms.Following') : t('Subscriptions.Platforms.Follow')"
        :icon="['fas', followed ? 'check' : 'user-plus']"
        :disabled="busy"
        theme="primary"
        :variant="followed ? 'tonal' : 'filled'"
        @click="toggle"
      />
    </div>
  </div>
</template>

<script setup>
import { computed, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'

import FtButton from '../FtButton/FtButton.vue'
import FtRetryImage from '../FtRetryImage.vue'

import store from '../../store/index'
import { useMetadataWrapped } from '../../composables/useMetadataWrapped'
import { followRssFeed, removeRssFeeds } from '../../helpers/rssFeedActions'

const props = defineProps({
  /** @type {import('vue').PropType<import('../../helpers/podcasts').PodcastSearchResult>} */
  podcast: {
    type: Object,
    required: true
  },
  layout: {
    type: String,
    default: 'grid'
  }
})

const { t } = useI18n()
const metadataWrapped = useMetadataWrapped(useTemplateRef('metadataLine'))

const followed = computed(() => store.getters.getFollowedRssFeeds.some(feed => feed.url === props.podcast.feedUrl))
const busy = ref(false)

async function toggle() {
  if (busy.value) return
  busy.value = true
  try {
    if (followed.value) {
      await removeRssFeeds(new Set([props.podcast.feedUrl]), t)
    } else {
      await followRssFeed(props.podcast.feedUrl, t)
    }
  } finally {
    busy.value = false
  }
}
</script>

<style scoped lang="scss" src="../FtListChannel/FtListChannel.scss" />
