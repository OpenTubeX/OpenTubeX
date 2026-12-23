<template>
  <FtInlineMetadata
    class="datePublishedAndViewCount"
    :class="{ compactStats: compact }"
    icon-labels
  >
    <span
      v-if="showSkeleton"
      class="metadataLineSkeleton ft-shimmer"
      aria-hidden="true"
    />
    <!-- The compact line leads with the views and says when, the full one adds the date and category -->
    <template v-else-if="compact">
      <span
        v-if="parsedViewCount"
        class="videoViews"
      ><FtIcon
        :icon="['fas', 'eye']"
        class="statIcon"
        aria-hidden="true"
      />{{ parsedViewCount }}</span>
      <span
        v-if="isPremiereInProgress"
        class="publishedDate"
      ><FtIcon
        :icon="['fas', 'tower-broadcast']"
        class="statIcon"
        aria-hidden="true"
      />{{ t('Video.Premiere started', { timeAgo: publishedTimeAgo }) }}</span>
      <span
        v-else-if="publishedTimeAgo && !showExactPublishDates"
        class="publishedTimeAgo"
        :title="publishedDateText || null"
      ><FtIcon
        :icon="['fas', 'clock']"
        class="statIcon"
        aria-hidden="true"
      />{{ publishedTimeAgo }}</span>
      <!-- Also for upcoming videos, which have no time ago yet -->
      <span
        v-else-if="dateString"
        class="publishedDate"
        :title="publishedDateText"
      ><FtIcon
        :icon="['fas', 'calendar-days']"
        class="statIcon"
        role="img"
        :aria-label="publishedString"
      />{{ dateString }}</span>
    </template>
    <template v-else>
      <span
        v-if="isPremiereInProgress"
        class="publishedDate"
      ><FtIcon
        :icon="['fas', 'tower-broadcast']"
        class="statIcon"
        aria-hidden="true"
      />{{ t('Video.Premiere started', { timeAgo: publishedTimeAgo }) }}</span>
      <span
        v-else-if="publishedDateText"
        class="publishedDate"
        :title="publishedDateText"
      ><FtIcon
        :icon="['fas', 'calendar-days']"
        class="statIcon"
        role="img"
        :aria-label="publishedString"
      />{{ dateString }}</span>
      <span
        v-if="publishedTimeAgo && !isPremiereInProgress"
        class="publishedTimeAgo"
      ><FtIcon
        :icon="['fas', 'clock']"
        class="statIcon"
        aria-hidden="true"
      />{{ publishedTimeAgo }}</span>
      <span
        v-if="parsedViewCount"
        class="videoViews"
      ><FtIcon
        :icon="['fas', 'eye']"
        class="statIcon"
        aria-hidden="true"
      />{{ parsedViewCount }}</span>
      <bdi
        v-if="category"
        class="videoCategory"
        :title="`${t('Description.Video Category')} ${category}`"
      ><FtIcon
        :icon="['fas', 'icons']"
        class="statIcon"
        role="img"
        :aria-label="t('Description.Video Category')"
      />{{ category }}</bdi>
    </template>
  </FtInlineMetadata>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtInlineMetadata from '../FtInlineMetadata/FtInlineMetadata.vue'

import store from '../../store'
import { useRelativeTimeClock } from '../../composables/useRelativeTimeClock'
import { formatDate } from '../../helpers/dateFormat'
import { formatNumber, formatViewCount, getRelativeTimeFromDate } from '../../helpers/utils'

const props = defineProps({
  published: { type: Number, required: true },
  viewCount: { type: Number, default: null },
  category: { type: String, default: '' },
  isLive: { type: Boolean, default: false },
  isLiveContent: { type: Boolean, default: false },
  /** The watch-next data that holds the date is still loading */
  pending: { type: Boolean, default: false },
  /** One line of views and when it was published, as on the phone description card */
  compact: { type: Boolean, default: false }
})

const { locale, t } = useI18n()
const relativeTimeNow = useRelativeTimeClock()

const dateFormat = computed(() => store.getters.getDateFormat)

/** @type {import('vue').ComputedRef<boolean>} */
const showExactPublishDates = computed(() => store.getters.getShowExactPublishDates)

/** @type {import('vue').ComputedRef<boolean>} */
const hideVideoViews = computed(() => store.getters.getHideVideoViews)

/** @type {import('vue').ComputedRef<boolean>} */
const shortenViewCounts = computed(() => store.getters.getShortenViewCounts)

const parsedViewCount = computed(() => {
  if (hideVideoViews.value || props.viewCount == null) {
    return null
  }

  // The compact line has room for a short count only, and the sheet shows the full one
  const count = props.compact
    ? formatNumber(props.viewCount, { notation: 'compact' })
    : formatViewCount(props.viewCount, shortenViewCounts.value)
  return t('Global.Counts.View Count', { count }, props.viewCount)
})

const validPublishedDate = computed(() => {
  if (!Number.isFinite(props.published) || props.published <= 0) return null

  const date = new Date(props.published)
  return Number.isNaN(date.getTime()) ? null : date
})

const dateString = computed(() => {
  if (!validPublishedDate.value) return ''

  const localeDateString = formatDate(
    validPublishedDate.value,
    locale.value,
    dateFormat.value,
    { dateStyle: 'medium' }
  )
  // replace spaces with no break spaces to make the date act as a single entity while wrapping
  return localeDateString.replaceAll(' ', '\u00A0')
})

const publishedTimeAgo = computed(() => {
  if (!locale.value || !validPublishedDate.value || props.published > relativeTimeNow.value) {
    return ''
  }

  return getRelativeTimeFromDate(props.published, false, true, relativeTimeNow.value)
})

const isPremiereInProgress = computed(() => {
  return props.isLive && !props.isLiveContent
})

const publishedString = computed(() => {
  // Upcoming videos haven't been published yet, so label the date like the watch page's countdown
  if (validPublishedDate.value && props.published > relativeTimeNow.value) {
    return t('Video.Premieres')
  } else if (props.isLive && props.isLiveContent) {
    return t('Video.Started streaming on')
  } else if (props.isLiveContent && !props.isLive) {
    return t('Video.Streamed on')
  } else {
    return t('Video.Published on')
  }
})

const publishedDateText = computed(() => {
  if (!dateString.value) {
    return ''
  }

  return `${publishedString.value} ${dateString.value}`
})

const showSkeleton = computed(() => props.pending && !isPremiereInProgress.value && !publishedDateText.value)
</script>

<style scoped src="./WatchVideoStats.css" />
