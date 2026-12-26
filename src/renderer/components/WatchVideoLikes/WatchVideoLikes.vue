<template>
  <div
    v-if="canRate || (!hideVideoLikesAndDislikes && (likeCount !== null || dislikeCount !== null))"
    class="likeBarContainer"
    :class="{ stacked }"
  >
    <div class="likeSection">
      <div
        v-if="likePercentageRatio !== null && !hideVideoLikesAndDislikes"
        class="likeBar"
        :style="{ background: `linear-gradient(to right, var(--accent-color) ${likePercentageRatio}%, #9E9E9E ${likePercentageRatio}%)` }"
      />
      <div
        v-if="canRate"
        class="likeCounts"
      >
        <button
          v-for="{ type, name, label, icon, count } in rateButtons"
          :key="type"
          type="button"
          class="rateButton"
          :class="name"
          :aria-pressed="rating === type"
          :aria-label="count === null ? label : t('Display Label', { label, value: formatNumber(count) })"
          :title="label"
          @click="rateVideo(videoId, type, likeCount, dislikeCount)"
        >
          <FtIcon
            :icon="['fas', rating === type ? `${icon}-filled` : icon]"
          />
          <!-- The phone toolbar labels every button, by name without a count -->
          <span
            v-if="count !== null || stacked"
            class="countValue"
          >{{ count === null ? label : formatCount(count) }}</span>
        </button>
      </div>
      <div
        v-else
        class="likeCounts"
      >
        <span
          v-if="likeCount !== null"
          class="likeCount"
          role="img"
          :aria-label="t('Global.Counts.Like Count', { count: parsedLikeCount }, likeCount)"
        ><FtIcon
          :icon="['fas', 'thumbs-up']"
        /> <span class="countValue">{{ formatCount(likeCount) }}</span></span>
        <span
          v-if="dislikeCount !== null"
          class="dislikeCount"
          role="img"
          :aria-label="`${parsedDislikeCount} ${t('Video.External Media.Dislikes', {}, dislikeCount)}`"
        ><FtIcon
          :icon="['fas', 'thumbs-down']"
        /> <span class="countValue">{{ formatCount(dislikeCount) }}</span></span>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { FtIcon } from '@opentubex/icons'

import { formatNumber } from '../../helpers/utils'
import { getYouTubeSyncKey, isSignedInToYouTube } from '../../helpers/youtube-account-state'
import { getYouTubeVideoRating } from '../../helpers/api/youtube-account'
import {
  getShownAccountCount,
  getShownVideoDislikeCount,
  getVideoRating,
  rateVideo,
  startAccountRatingsRead
} from '../../helpers/accountRatings'
import store from '../../store'

const props = defineProps({
  likeCount: { type: Number, default: null },
  dislikeCount: { type: Number, default: null },
  // Rating needs a YouTube video and a signed-in YouTube account.
  videoId: { type: String, default: '' },
  /** Joins a labeled toolbar, with each count below its icon and no like bar */
  stacked: { type: Boolean, default: false }
})

const { t } = useI18n()

const hideVideoLikesAndDislikes = computed(() => store.getters.getHideVideoLikesAndDislikes)

const parsedLikeCount = computed(() => props.likeCount === null ? null : formatNumber(props.likeCount))
const parsedDislikeCount = computed(() => props.dislikeCount === null ? null : formatNumber(props.dislikeCount))

/**
 * The stacked buttons' columns only fit compact counts, which their labels spell out.
 * @param {number} count
 */
function formatCount(count) {
  return props.stacked ? formatNumber(count, { notation: 'compact' }) : formatNumber(count)
}

const canRate = computed(() => props.videoId !== '' && isSignedInToYouTube(store.getters))

// The rating made here, or read from YouTube when the setting allows it.
const rating = computed(() => canRate.value ? getVideoRating(props.videoId) : null)

// The public counts lack a rating made here, unless they loaded since.
const shownLikeCount = computed(() => getShownAccountCount('video', props.videoId, props.likeCount))
const shownDislikeCount = computed(() => getShownVideoDislikeCount(props.videoId, props.dislikeCount))

const rateButtons = computed(() => [
  { type: 'LIKE', name: 'likeCount', label: t('YouTube Account.Like'), icon: 'thumbs-up', count: shownLikeCount.value },
  { type: 'DISLIKE', name: 'dislikeCount', label: t('YouTube Account.Dislike'), icon: 'thumbs-down', count: shownDislikeCount.value }
].map(button => hideVideoLikesAndDislikes.value ? { ...button, count: null } : button))

const likePercentageRatio = computed(() => {
  const likes = canRate.value ? shownLikeCount.value : props.likeCount
  const dislikes = canRate.value ? shownDislikeCount.value : props.dislikeCount
  if (likes === null || dislikes === null) return null
  const total = likes + dislikes
  return total === 0 ? null : Math.round((likes / total) * 100)
})

// Opt-in, because reading the rating tells YouTube which videos are opened.
// Each channel of the account has its own rating, and the sync key stays
// when a token refresh replaces the account.
watch([
  () => props.videoId,
  canRate,
  () => store.getters.getYouTubeAccountLoadRatings,
  () => getYouTubeSyncKey(store.getters.getYouTubeAccount)
], async ([videoId, signedIn]) => {
  const read = signedIn ? startAccountRatingsRead() : null
  if (!read) return
  try {
    const current = await getYouTubeVideoRating(videoId, read.account)
    // A response without the rating says nothing about it.
    if (current !== null) read.apply('video', [[videoId, current === 'INDIFFERENT' ? null : current]])
  } catch (error) {
    // The rating made here shows instead.
    console.error(error)
  }
}, { immediate: true })
</script>

<style scoped src="./WatchVideoLikes.css" />
