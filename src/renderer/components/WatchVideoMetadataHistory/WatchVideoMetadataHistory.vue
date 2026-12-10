<template>
  <FtPrompt
    :label="$t('Settings.Privacy Settings.Cache Video Metadata')"
    card-class="videoMetadataHistoryPrompt"
    fixed-layout
    @click="emit('close')"
  >
    <div class="historySections">
      <section
        v-if="titleHistory.length > 0"
        class="historySection"
      >
        <h3>{{ $t('Video.Metadata Cache.Title History') }}</h3>
        <ol class="textHistory">
          <li
            v-for="(version, index) in titleHistory"
            :key="versionKey(version, index)"
            class="historyEntry"
          >
            <div class="historyEntryHeader">
              <strong>{{ versionLabel(index) }}</strong>
              <time :datetime="dateTime(version.cachedAt)">{{ formatDate(version.cachedAt) }}</time>
            </div>
            <div
              class="metadataText"
              dir="auto"
            >
              {{ version.value }}
            </div>
          </li>
        </ol>
      </section>

      <section
        v-if="thumbnailHistory.length > 0"
        class="historySection"
      >
        <h3>{{ $t('Video.Metadata Cache.Thumbnail History') }}</h3>
        <ol class="thumbnailHistory">
          <li
            v-for="(version, index) in thumbnailHistory"
            :key="versionKey(version, index)"
            class="historyEntry"
          >
            <div class="historyEntryHeader">
              <strong>{{ versionLabel(index) }}</strong>
              <time :datetime="dateTime(version.cachedAt)">{{ formatDate(version.cachedAt) }}</time>
            </div>
            <div class="thumbnailFrame">
              <FtRetryImage
                v-if="thumbnailSource(version)"
                :src="thumbnailSource(version)"
                sizes="280px"
                :alt="versionLabel(index)"
              />
            </div>
          </li>
        </ol>
      </section>

      <section
        v-if="descriptionHistory.length > 0"
        class="historySection"
      >
        <h3>{{ $t('Video.Metadata Cache.Description History') }}</h3>
        <ol class="textHistory">
          <li
            v-for="(version, index) in descriptionHistory"
            :key="versionKey(version, index)"
            class="historyEntry"
          >
            <div class="historyEntryHeader">
              <strong>{{ versionLabel(index) }}</strong>
              <time :datetime="dateTime(version.cachedAt)">{{ formatDate(version.cachedAt) }}</time>
            </div>
            <div
              ref="descriptionScrollers"
              v-overlay-scrollbars
              class="metadataText metadataDescription"
              dir="auto"
            >
              <div class="metadataDescriptionContent">
                {{ version.value || $t('Video.Metadata Cache.Empty') }}
              </div>
            </div>
          </li>
        </ol>
      </section>
    </div>

    <template #footer>
      <FtFlexBox>
        <FtButton
          :label="$t('Close')"
          :icon="['fas', 'xmark']"
          @click="emit('close')"
        />
      </FtFlexBox>
    </template>
  </FtPrompt>
</template>

<script setup>
import FtRetryImage from '../FtRetryImage.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { getDescriptionText } from '../../helpers/descriptionLinks'
import { clampOverlayScrollTop } from '../../helpers/overlayScrollbars'
import { formatDateTime } from '../../helpers/dateFormat'
import store from '../../store'
import FtButton from '../FtButton/FtButton.vue'
import FtFlexBox from '../ft-flex-box/ft-flex-box.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'

const props = defineProps({
  history: {
    type: Object,
    required: true
  },
  /** Also lists the latest values, which pages of removed videos no longer show. */
  includeLatest: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['close'])
const { locale, t } = useI18n()
const descriptionScrollers = useTemplateRef('descriptionScrollers')
const dateFormat = computed(() => store.getters.getDateFormat)
const timeFormat = computed(() => store.getters.getTimeFormat)

let descriptionResizeObserver = null

onMounted(() => {
  nextTick(() => {
    const scrollers = descriptionScrollers.value ?? []
    const clampDescriptions = () => {
      for (const scroller of scrollers) {
        const content = scroller.firstElementChild
        if (content) clampOverlayScrollTop(scroller, content)
      }
    }

    if (typeof ResizeObserver === 'function') {
      descriptionResizeObserver = new ResizeObserver(clampDescriptions)
      for (const scroller of scrollers) {
        descriptionResizeObserver.observe(scroller)
        if (scroller.firstElementChild) {
          descriptionResizeObserver.observe(scroller.firstElementChild)
        }
      }
    }
    clampDescriptions()
  })
})

onBeforeUnmount(() => descriptionResizeObserver?.disconnect())

const materializedRevisions = computed(() => {
  let thumbnail = null

  return props.history.revisions.map(revision => {
    if (revision.hasThumbnailChange) thumbnail = revision.thumbnail
    return { ...revision, thumbnail }
  })
})

function createFieldHistory(valueForRevision) {
  const versions = []
  let previousValue
  let hasPreviousValue = false

  for (const revision of materializedRevisions.value) {
    const value = valueForRevision(revision)
    if (!hasPreviousValue || value !== previousValue) {
      versions.push({ ...revision, value })
      previousValue = value
      hasPreviousValue = true
    }
  }

  // The latest value is already visible on the watch page; this modal only
  // presents values which the video used previously.
  if (!props.includeLatest) versions.pop()
  return versions.reverse()
}

const titleHistory = computed(() => {
  const versions = createFieldHistory(revision => revision.title)
  const shownTitles = new Set(versions.map(({ value }) => value))
  // Feed titles arrive oldest first; keep the latest time each one was seen.
  for (const { title, observedAt } of (props.history.feedTitles ?? []).toReversed()) {
    if (shownTitles.has(title)) continue
    shownTitles.add(title)
    versions.push({ _id: `feed-${observedAt}`, value: title, cachedAt: observedAt })
  }

  return versions.sort((a, b) => b.cachedAt - a.cachedAt)
})
// Earlier versions saved descriptions as the HTML that the watch page rendered
// from the local API, but as plain text from the Invidious API. Only the
// rendering has links, images, and escaped characters.
const RENDERED_DESCRIPTION_PATTERN = /<a href="|<img src="|&(?:amp|lt|gt|quot|apos);/
const descriptionHistory = computed(() => createFieldHistory(({ description = '', plainDescription }) =>
  !plainDescription && RENDERED_DESCRIPTION_PATTERN.test(description) ? getDescriptionText(description) : description
))
const thumbnailHistory = computed(() => createFieldHistory(revision => revision.thumbnail ?? revision.thumbnailUrl))

function versionLabel(index) {
  return t('Video.Metadata Cache.Previous Version', { number: index + 1 })
}

function formatDate(cachedAt) {
  return formatDateTime(
    cachedAt,
    locale.value,
    dateFormat.value,
    { dateStyle: 'medium' },
    { timeStyle: 'short' },
    timeFormat.value
  )
}

function dateTime(cachedAt) {
  return new Date(cachedAt).toISOString()
}

function versionKey(version, index) {
  return `${version._id ?? version.cachedAt}-${index}`
}

function thumbnailSource(version) {
  return version.thumbnail || version.thumbnailUrl
}
</script>

<style scoped src="./WatchVideoMetadataHistory.css" />
