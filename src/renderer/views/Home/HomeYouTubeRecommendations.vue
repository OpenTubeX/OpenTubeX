<template>
  <div :aria-busy="feed.loading">
    <FtLoader v-if="feed.loading && feed.videos.length === 0" />
    <div
      v-else-if="feed.videos.length === 0"
      class="youtubeRecommendationStatus"
      role="status"
    >
      <p>
        {{ feed.failed ? t('YouTube Account.Recommendations Failed') : t('Home Page.No recommendations') }}
      </p>
      <FtButton
        v-if="feed.failed"
        :label="t('Settings.Sync Settings.Try Again')"
        :icon="['fas', 'arrows-rotate']"
        @click="feed.load()"
      />
      <!-- Later pages can have videos that are not hidden. -->
      <FtButton
        v-else-if="feed.continuation"
        :label="t('Subscriptions.Load More Videos')"
        :icon="['fas', 'angle-down']"
        @click="feed.loadMore()"
      />
    </div>
    <!-- The overview's row of compact tiles -->
    <slot
      v-else-if="preview"
      name="preview"
      :videos="feed.videos"
    />
    <template v-else>
      <FtAutoGrid
        :grid="listType !== 'list'"
        :item-count="feed.videos.length"
      >
        <HomeRecommendationEntry
          v-for="video in feed.videos"
          :key="video.videoId"
          :data="video"
          :layout="listType"
          class="youtubeRecommendationEntry"
        >
          <FtBlockedItem
            :blocked="feed.isBlurred(video)"
            :reveal-key="video.videoId"
          >
            <FtListVideo
              :data="video"
              appearance="result"
              can-hide-video
            />
          </FtBlockedItem>
        </HomeRecommendationEntry>
      </FtAutoGrid>
      <!-- After a failed page, the button tries again -->
      <FtAutoLoadNextPageWrapper
        v-if="feed.continuation"
        :key="autoLoadRevision"
        :loading="feed.loading"
        :paused="feed.failed || !autoLoad"
        @load-next-page="feed.loadMore()"
      >
        <FtButton
          class="youtubeRecommendationLoadMore"
          :label="t('Subscriptions.Load More Videos')"
          :icon="['fas', 'angle-down']"
          @click="feed.loadMore()"
        />
      </FtAutoLoadNextPageWrapper>
    </template>
  </div>
</template>

<script setup>
import { useI18n } from 'vue-i18n'

import FtAutoGrid from '../../components/FtAutoGrid/FtAutoGrid.vue'
import FtAutoLoadNextPageWrapper from '../../components/FtAutoLoadNextPageWrapper.vue'
import FtBlockedItem from '../../components/FtBlockedItem/FtBlockedItem.vue'
import FtButton from '../../components/FtButton/FtButton.vue'
import FtListVideo from '../../components/FtListVideo/FtListVideo.vue'
import FtLoader from '../../components/FtLoader/FtLoader.vue'
import HomeRecommendationEntry from './HomeRecommendationEntry.vue'

import { useAutoLoadRevision } from '../../composables/useAutoLoadRevision'
import { useListType } from '../../composables/useListType'

const props = defineProps({
  /** The reactive state of useHomeYouTubeRecommendations */
  feed: { type: Object, required: true },
  /** Shows the preview slot's row on the overview instead of the whole feed. */
  preview: { type: Boolean, default: false },
  /** Loads more as the end comes into view. Otherwise waits for the Load more button. */
  autoLoad: { type: Boolean, default: true },
})

const { t } = useI18n()

const listType = useListType()
const autoLoadRevision = useAutoLoadRevision(() => props.feed.continuation, () => props.autoLoad)
</script>

<style scoped>
.youtubeRecommendationStatus {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

/* One cell, so the card fills the row's height as it did without the shell. */
.youtubeRecommendationEntry {
  display: grid;
  min-inline-size: 0;
}

.youtubeRecommendationLoadMore {
  margin-inline: auto;
}
</style>
