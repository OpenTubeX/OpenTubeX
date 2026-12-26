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
    <template v-else>
      <span
        v-for="stat in stats"
        :key="stat.name"
        :class="stat.name"
        :title="stat.title"
      ><FtIcon
        :icon="stat.icon"
        class="statIcon"
        :role="stat.label ? 'img' : null"
        :aria-label="stat.label"
        :aria-hidden="stat.label ? null : 'true'"
      />{{ stat.text }}</span>
      <bdi
        v-if="category && !compact"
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

/** The compact line leads with the views and says when, the full one adds the date. */
const stats = computed(() => {
  const views = parsedViewCount.value && { name: 'videoViews', icon: ['fas', 'eye'], text: parsedViewCount.value }
  const premiere = isPremiereInProgress.value && {
    name: 'publishedDate',
    icon: ['fas', 'tower-broadcast'],
    text: t('Video.Premiere started', { timeAgo: publishedTimeAgo.value })
  }
  const timeAgo = publishedTimeAgo.value && { name: 'publishedTimeAgo', icon: ['fas', 'clock'], text: publishedTimeAgo.value }
  // Also for upcoming videos, which have no time ago yet
  const date = dateString.value && {
    name: 'publishedDate',
    icon: ['fas', 'calendar-days'],
    label: publishedString.value,
    text: dateString.value,
    title: publishedDateText.value
  }

  return (props.compact
    ? [views, premiere || (!showExactPublishDates.value && timeAgo && { ...timeAgo, title: publishedDateText.value }) || date]
    : [premiere || date, !premiere && timeAgo, views]
  ).filter(Boolean)
})

const showSkeleton = computed(() => props.pending && !isPremiereInProgress.value && !publishedDateText.value)
</script>

<style scoped src="./WatchVideoStats.css" />
