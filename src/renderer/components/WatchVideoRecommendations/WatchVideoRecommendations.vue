<template>
  <FtCard
    v-if="visibleData.length > 0 || filtersHideAll || nextPage"
    class="relative watchVideoRecommendations"
    :class="{ fullscreenRecommendations: fullscreenOverlay }"
  >
    <header
      class="VideoRecommendationsTopBar recommendationsDockHeader"
      :class="{ fullscreenDockHeader: fullscreenOverlay }"
    >
      <h3>
        <FtIcon
          v-if="fullscreenOverlay"
          :icon="['fas', 'circle-play']"
        />
        {{ offline ? $t("Downloads.Available Offline") : $t("Up Next") }}
      </h3>
      <WatchVideoRecommendationOptions v-if="!offline && !fullscreenOverlay" />
      <button
        v-if="fullscreenOverlay"
        type="button"
        class="fullscreenDockClose"
        :aria-label="$t('Close')"
        :title="$t('Close')"
        @click="emit('close')"
      >
        <FtIcon :icon="['fas', 'xmark']" />
      </button>
    </header>
    <div
      ref="scroller"
      v-overlay-scrollbars="fullscreenOverlay"
      class="recommendationsScroller"
    >
      <div
        ref="content"
        class="recommendationsContent"
      >
        <template v-if="offline">
          <FtBlockedItem
            v-for="video in visibleData"
            :key="video.videoId"
            :blocked="isBlurredByBlockLists(video, { hideChannelsBasedOnText: false })"
            :reveal-key="video.videoId"
          >
            <router-link
              :to="video.route"
              :data-tab-title="video.title"
              class="offlineDownloadRecommendation downloadedContent"
              @click="pausePlayer"
            >
              <FtRetryImage
                :src="hideThumbnails ? thumbnailPlaceholder : video.thumbnail || thumbnailPlaceholder"
                sizes="120px"
                alt=""
                class="offlineDownloadThumbnail"
                :class="{ blur: blurThumbnails }"
              />
              <span class="offlineDownloadText">
                <span class="offlineDownloadTitle">{{ video.title }}</span>
                <span
                  v-if="video.author"
                  class="offlineDownloadAuthor"
                >{{ video.author }}</span>
              </span>
            </router-link>
          </FtBlockedItem>
        </template>
        <p
          v-else-if="visibleData.length === 0 && filtersHideAll"
          class="recommendationsFilteredEmpty"
        >
          {{ $t('Video.Up Next Filters Hide All') }}
        </p>
        <!-- Match the five loading rows so the card is populated when the skeleton disappears or filters change. -->
        <template v-else>
          <FtWindowedListItem
            v-for="(video, index) in visibleData"
            :key="video.videoId"
            class="recommendationItem"
            :keep-mounted="index < 5"
          >
            <FtBlockedItem
              :blocked="isBlurredByBlockLists(video, { hideChannelsBasedOnText: false })"
              :reveal-key="video.videoId"
            >
              <FtListVideo
                :data="video"
                appearance="recommendation"
                force-list-type="list"
                can-hide-video
                @pause-player="pausePlayer"
              />
            </FtBlockedItem>
          </FtWindowedListItem>
        </template>
        <!-- After a failed page, the button tries again -->
        <FtAutoLoadNextPageWrapper
          v-if="nextPage"
          :key="autoLoadRevision"
          class="recommendationsMore"
          :loading="loadingMore"
          :paused="!autoLoad"
          @load-next-page="emit('load-more')"
        >
          <FtButton
            class="recommendationsLoadMore"
            :label="$t('Subscriptions.Load More Videos')"
            :icon="['fas', 'angle-down']"
            @click="emit('load-more')"
          />
        </FtAutoLoadNextPageWrapper>
      </div>
    </div>
  </FtCard>
</template>

<script setup>

import { computed, useTemplateRef } from 'vue'
import { FtIcon } from '@opentubex/icons'
import { useScrollClamp } from '../../composables/useScrollClamp'
import { useAutoLoadRevision } from '../../composables/useAutoLoadRevision'
import { restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import FtAutoLoadNextPageWrapper from '../FtAutoLoadNextPageWrapper.vue'
import FtBlockedItem from '../FtBlockedItem/FtBlockedItem.vue'
import FtButton from '../FtButton/FtButton.vue'
import FtCard from '../ft-card/ft-card.vue'
import FtListVideo from '../FtListVideo/FtListVideo.vue'
import FtRetryImage from '../FtRetryImage.vue'
import FtWindowedListItem from '../FtWindowedListItem/FtWindowedListItem.vue'
import WatchVideoRecommendationOptions from './WatchVideoRecommendationOptions.vue'
import { isBlurredByBlockLists } from '../../helpers/blockedItems'
import { isVideoHiddenByPreferences } from '../../helpers/subscriptionFilters'
import store from '../../store'
import thumbnailPlaceholder from '../../assets/img/thumbnail_placeholder.svg'

const props = defineProps({
  fullscreenOverlay: { type: Boolean, default: false },
  data: {
    type: Array,
    required: true
  },
  offline: {
    type: Boolean,
    default: false
  },
  // The Up Next filters left nothing, so the card stays to show them.
  filtersHideAll: {
    type: Boolean,
    default: false
  },
  /** Identifies the page that `load-more` asks for, null after the last one */
  nextPage: {
    type: Function,
    default: null
  },
  loadingMore: {
    type: Boolean,
    default: false
  },
  /** Loads more as the end comes into view. Otherwise waits for the button. */
  autoLoad: {
    type: Boolean,
    default: true
  }
})

const autoLoadRevision = useAutoLoadRevision(() => props.nextPage, () => props.autoLoad)

const visibleData = computed(() => props.offline
  ? props.data
  : props.data.filter(video => !isVideoHiddenByPreferences(video, {
      hiddenChannelNames: store.getters.getChannelsHiddenNamesToRemove,
      hiddenVideoIds: store.getters.getVideosHiddenIdsToRemove,
      aiSlopChannels: store.getters.getAiSlopBlockedChannels,
      forbiddenTitles: store.getters.getForbiddenTitlesToRemove,
      hideChannelsBasedOnText: false,
      membersOnlyChannelIds: store.getters.getMembersOnlyChannelIdSet,
    })))

const emit = defineEmits(['pause-player', 'close', 'load-more'])
const hideThumbnails = computed(() => store.getters.getThumbnailPreference === 'hidden')
const blurThumbnails = computed(() => store.getters.getBlurThumbnails)
const scroller = useTemplateRef('scroller')
const content = useTemplateRef('content')
const clampScroll = useScrollClamp(scroller, content)

function getScrollTop() {
  return scroller.value?.scrollTop ?? 0
}

function restoreScrollTop(position) {
  if (!props.fullscreenOverlay || !scroller.value) return
  restoreOverlayScrollTop(scroller.value, position)
  clampScroll()
}

defineExpose({ getScrollTop, restoreScrollTop })

function pausePlayer() {
  emit('pause-player')
}
</script>

<style scoped src="./WatchVideoRecommendations.css" />
