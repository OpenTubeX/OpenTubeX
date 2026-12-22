<template>
  <FtCard
    class="transcriptCard"
    :class="{ transcriptCardFullscreen: fullscreenOverlay }"
    :style="{ '--sidebar-panel-max-block-size': listSize ? `${listSize + 280}px` : null }"
  >
    <Teleport
      :to="phonePanelHeader || 'body'"
      :disabled="!phonePanelHeader"
    >
      <div
        ref="transcriptHeader"
        class="transcriptHeader"
        :class="{ oneRowTranscriptHeader: oneRowHeader }"
      >
        <h3 class="transcriptTitle">
          <FtIcon
            v-if="oneRowHeader"
            class="transcriptTitleIcon"
            :icon="['fas', 'file-lines']"
            aria-hidden="true"
          />
          <span
            ref="titleLabel"
            class="transcriptTitleLabel"
          >{{ t('Video.Transcript.Title') }}</span>
        </h3>
        <div
          class="transcriptHeaderActions"
          @focusout="handleHeaderActionsFocusout"
          @keydown.esc="closeLanguageMenu"
        >
          <button
            type="button"
            class="transcriptHeaderAction"
            :class="{ active: searchOpen }"
            :title="t('Video.Transcript.Search')"
            :aria-label="t('Video.Transcript.Search')"
            :aria-expanded="String(searchOpen)"
            @click="toggleTranscriptSearch"
          >
            <FtIcon :icon="['fas', 'magnifying-glass']" />
          </button>
          <button
            v-if="captions.length > 1"
            type="button"
            class="transcriptHeaderAction transcriptLanguageAction"
            :class="{ active: languageMenuOpen }"
            :disabled="offline"
            :title="t('Video.Transcript.Language')"
            :aria-label="t('Video.Transcript.Language')"
            :aria-expanded="String(languageMenuOpen)"
            @click="languageMenuOpen = !languageMenuOpen"
          >
            <FtIcon :icon="['fas', 'language']" />
          </button>
          <div
            v-if="captions.length > 0"
            class="transcriptActions"
          >
            <FtIconButton
              :title="t('Copy')"
              :icon="['fas', 'copy']"
              :disabled="isLoading || segments.length === 0"
              theme="base-no-default"
              @click="copyTranscript"
            />
            <FtIconButton
              :title="t('Video.Transcript.Save')"
              :icon="['fas', 'download']"
              :disabled="isLoading || segments.length === 0"
              theme="base-no-default"
              @click="saveTranscript"
            />
          </div>
          <button
            v-if="oneRowHeader && captions.length > 0"
            type="button"
            class="transcriptHeaderAction transcriptMoreAction"
            :title="t('More')"
            :aria-label="t('More')"
            aria-haspopup="menu"
            @click="openHeaderMenu($event.currentTarget)"
          >
            <FtIcon
              :icon="['fas', 'ellipsis-vertical']"
              aria-hidden="true"
            />
          </button>
          <FtIconButton
            v-if="!phonePanelHeader"
            :title="t('Video.Transcript.Close')"
            :icon="['fas', 'xmark']"
            theme="base-no-default"
            @click="emit('close')"
          />
          <div
            v-if="languageMenuOpen"
            ref="languageMenu"
            v-overlay-scrollbars
            class="transcriptLanguageMenu panelMenu"
          >
            <div
              ref="languageList"
              class="transcriptLanguages"
            >
              <button
                v-for="(caption, index) in captions"
                :key="index"
                type="button"
                class="panelMenuItem"
                :class="{ selected: selectedCaptionIndex === String(index) }"
                @click="selectCaptionLanguage(index)"
              >
                <span
                  class="panelMenuIcon"
                  aria-hidden="true"
                >
                  <FtIcon :icon="['fas', 'closed-captioning']" />
                </span>
                <span>{{ caption.label }}</span>
                <FtIcon
                  v-if="selectedCaptionIndex === String(index)"
                  :icon="['fas', 'check']"
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <div
      v-if="captions.length > 0 && searchOpen"
      class="transcriptControls"
    >
      <FtInput
        ref="searchInput"
        input-type="search"
        :value="searchQuery"
        :label="t('Video.Transcript.Search')"
        :icon="['fas', 'magnifying-glass']"
        :placeholder="t('Form Inputs.Search Text Hint')"
        :show-action-button="false"
        @input="searchQuery = $event"
      />
    </div>

    <FtLoader v-if="isLoading" />
    <FtStatusMessage
      v-else-if="statusMessage"
      :tone="statusFailed ? 'error' : 'neutral'"
      :icon="statusIcon"
      :message="statusMessage"
    >
      <FtButton
        v-if="statusFailed"
        :label="t('User Playlists.SinglePlaylistView.Retry')"
        :icon="['fas', 'arrows-rotate']"
        variant="filled"
        theme="primary"
        @click="retryTranscript"
      />
      <FtButton
        v-else-if="translationSkipped"
        :label="t('Video.Transcript.Translate')"
        :icon="['fas', 'language']"
        variant="filled"
        theme="primary"
        @click="retryTranscript"
      />
    </FtStatusMessage>
    <div
      v-else
      class="transcriptList"
    >
      <div
        ref="segmentList"
        v-overlay-scrollbars
        class="transcriptSegments"
        :class="{ transcriptFadeTop, transcriptFadeBottom }"
        :style="{ '--panel-resize-size': listSize ? `${listSize}px` : null }"
        role="list"
        :aria-label="t('Video.Transcript.Title')"
        @scroll="updateTranscriptFadeState"
        @scrollend="continueToEnd"
        @wheel.passive="handleWheel"
        @pointerdown="handlePointerDown"
        @touchstart.passive="handleTouchStart"
        @touchmove.passive="handleTouchMove"
        @keydown="handleKeydown"
      >
        <div
          ref="segmentContent"
          role="none"
          :style="syncSpace ? { paddingBlockEnd: `${syncSpace}px` } : null"
        >
          <FtWindowedListItem
            v-for="({ chunk, active, keepMounted }, chunkIndex) in segmentChunkStates"
            :key="`${segmentChunks.generation}-${chunkIndex}`"
            v-memo="[chunk, active, keepMounted]"
            class="transcriptChunk"
            role="none"
            :style="{ '--transcript-chunk-rows': chunk.length }"
            :initially-visible="chunkIndex === 0"
            :keep-mounted="keepMounted"
          >
            <div
              v-for="segment in chunk"
              :key="`${segment.start}-${segment.index}`"
              role="listitem"
            >
              <button
                :data-segment-index="segment.index"
                class="transcriptSegment"
                :class="{ active: segment.index === active }"
                :aria-current="segment.index === active ? 'true' : null"
                @click="playSegment(segment.start)"
              >
                <span class="transcriptTimestamp">{{ segment.timestamp }}</span>
                <span class="transcriptText">{{ segment.text }}</span>
              </button>
            </div>
          </FtWindowedListItem>
        </div>
      </div>
      <WatchPanelSyncButton
        v-model:block-size="syncButtonBlockSize"
        :visible="!following"
        :themed="!fullscreenOverlay"
        @sync="syncToActiveSegment"
      />
    </div>
    <FtPanelResizeHandle
      v-model="listSize"
      :target="segmentList"
      :disabled="fullscreenOverlay"
    />
  </FtCard>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { inject, computed, nextTick, onBeforeUnmount, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import store from '../../store/index'
import { getSubtitleRequestUrl } from '../../helpers/player/subtitleCookies'
import { TranslationDownloadNotConfirmedError } from '../../helpers/translation/downloadConfirmation'

import FtButton from '../FtButton/FtButton.vue'
import FtCard from '../ft-card/ft-card.vue'
import FtStatusMessage from '../FtStatusMessage/FtStatusMessage.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtInput from '../FtInput/FtInput.vue'
import FtLoader from '../FtLoader/FtLoader.vue'
import FtWindowedListItem from '../FtWindowedListItem/FtWindowedListItem.vue'
import FtPanelResizeHandle from '../FtPanelResizeHandle/FtPanelResizeHandle.vue'
import WatchPanelSyncButton from '../WatchPanelSyncButton/WatchPanelSyncButton.vue'
import { useScrollClamp } from '../../composables/useScrollClamp'
import { usePanelSize } from '../../composables/usePanelSize'
import { usePlaybackFollow } from '../../composables/usePlaybackFollow'
import { filterTranscriptSegments } from './transcriptSearch.js'
import { findActiveTranscriptSegmentIndex } from './activeTranscriptSegment.js'

import { clampOverlayScrollTop, restoreOverlayScrollTop } from '../../helpers/overlayScrollbars'
import {
  copyToClipboard,
  formatDurationAsTimestamp,
  showToast,
  writeFileWithPicker
} from '../../helpers/utils'
import { isRendered } from '../../helpers/rendered'
import { isReducedMotionEnabled } from '../../helpers/reducedMotion'
import { openButtonMenu } from '../../helpers/buttonMenu'

const phonePanelHeader = inject('phonePanelHeader', null)
const props = defineProps({
  offline: {
    type: Boolean,
    default: false
  },
  captions: {
    type: Array,
    default: () => []
  },
  currentTime: {
    type: [Number, Function],
    default: 0
  },
  preferredCaptionIndex: {
    type: Number,
    default: 0
  },
  videoTitle: {
    type: String,
    default: ''
  },
  fullscreenOverlay: {
    type: Boolean,
    default: false
  },
  // Whether the user opened the transcript for these captions, rather than it staying open for
  // the next video, which decides whether translating them can download a language model.
  requested: {
    type: Boolean,
    default: true
  }
})

const emit = defineEmits(['close', 'timestamp-event', 'loaded'])
const { t, locale } = useI18n()

const selectedCaptionIndex = ref(String(props.preferredCaptionIndex))
const languageMenuOpen = ref(false)

/**
 * Escape closes an open language menu without also closing the sheet or
 * leaving fullscreen. Otherwise it keeps its usual meaning.
 * @param {KeyboardEvent} event
 */
function closeLanguageMenu(event) {
  if (!languageMenuOpen.value) return
  event.stopPropagation()
  event.preventDefault()
  languageMenuOpen.value = false
}
const languageMenu = useTemplateRef('languageMenu')
const languageList = useTemplateRef('languageList')
const searchOpen = ref(false)
const searchQuery = ref('')
const segments = shallowRef([])
const isLoading = ref(false)
const loadFailed = ref(false)
// Whether the translation of the transcript needs a language model that wasn't downloaded
const translationSkipped = ref(false)
const segmentList = useTemplateRef('segmentList')
/** The list's height from the sidebar panel's resize handle */
const listSize = usePanelSize('opentubex-transcript-panel-height')
const segmentContent = useTemplateRef('segmentContent')
// Mounting chunks changes the content height without resizing the list.
useScrollClamp(segmentList, segmentContent)
const searchInput = useTemplateRef('searchInput')
const transcriptFadeTop = ref(false)
const transcriptFadeBottom = ref(false)

/** @type {AbortController|null} */
let loadController = null
let hasAlignedActiveSegment = false
let segmentResizeObserver = null

const normalizedSearchQuery = computed(() => searchQuery.value.trim().toLocaleLowerCase())
// Scrolling the list by hand stops it from following playback until the sync
// button, a segment click, a search, or another transcript brings it back.
// Search results do not follow playback.
const {
  following,
  syncSpace,
  syncButtonBlockSize,
  canScroll,
  continueToEnd,
  handleWheel,
  handleTouchStart,
  handleTouchMove,
  handlePointerDown,
  handleKeydown,
} = usePlaybackFollow(segmentList, () => normalizedSearchQuery.value === '')
const filteredSegments = computed(() => {
  return filterTranscriptSegments(segments.value, normalizedSearchQuery.value)
})
// Long videos have thousands of segments, so only the chunks near the viewport
// mount their rows. The chunk with the active segment always stays mounted, so
// the list can scroll to it. New segments replace every chunk and its height.
const SEGMENT_CHUNK_SIZE = 25
let segmentChunksGeneration = 0
const segmentChunks = computed(() => {
  const chunks = []
  for (let start = 0; start < filteredSegments.value.length; start += SEGMENT_CHUNK_SIZE) {
    chunks.push(filteredSegments.value.slice(start, start + SEGMENT_CHUNK_SIZE))
  }
  return { generation: ++segmentChunksGeneration, chunks }
})
const activeSegmentIndex = computed(() => {
  const time = typeof props.currentTime === 'function' ? props.currentTime() : props.currentTime
  return findActiveTranscriptSegmentIndex(segments.value, time)
})
// Rows read the active index of their chunk instead of the shared one, so a
// new active segment only rerenders the chunks it leaves and enters. The
// chunks around it stay mounted too, so the rows that share the viewport with
// it have their real heights when the list centers it.
const segmentChunkStates = computed(() => {
  const activeIndex = activeSegmentIndex.value
  const { chunks } = segmentChunks.value
  let activeChunk = -1
  if (activeIndex >= 0 && chunks.length > 0) {
    let low = 0
    let high = chunks.length - 1
    while (low <= high) {
      const mid = (low + high) >> 1
      const chunk = chunks[mid]
      if (activeIndex < chunk[0].index) high = mid - 1
      else if (activeIndex > chunk[chunk.length - 1].index) low = mid + 1
      else { activeChunk = mid; break }
    }
  }
  return chunks.map((chunk, index) => ({
    chunk,
    active: index === activeChunk ? activeIndex : -1,
    keepMounted: activeChunk !== -1 && Math.abs(index - activeChunk) <= 1,
  }))
})
const statusFailed = computed(() => props.captions.length > 0 && loadFailed.value)
const statusIcon = computed(() => {
  if (statusFailed.value) return ['fas', 'circle-exclamation']
  if (props.captions.length > 0 && translationSkipped.value) return ['fas', 'language']
  if (props.captions.length > 0 && segments.value.length > 0) return ['fas', 'magnifying-glass']
  return ['fas', 'file-lines']
})
const statusMessage = computed(() => {
  if (props.captions.length === 0) {
    return t('Video.Transcript.Unavailable')
  }
  if (loadFailed.value) {
    return t('Video.Transcript.Load Error')
  }
  if (translationSkipped.value) {
    return t('Video.Transcript.Not Translated')
  }
  if (segments.value.length === 0) {
    return t('Video.Transcript.Empty')
  }
  if (filteredSegments.value.length === 0) {
    return t('Video.Transcript.No Results')
  }

  return ''
})

// Opening the transcript, picking its language and retrying load what the user asked for.
// Later videos' captions, while it stays open, translate like automatic translations.
let loadRequestedByUser = props.requested

function retryTranscript() {
  loadRequestedByUser = true
  loadTranscript()
}

/** Loads the selected caption track */
async function loadTranscript() {
  const automatic = !loadRequestedByUser
  loadRequestedByUser = false
  const captions = props.captions
  if (props.offline) return
  loadController?.abort()
  loadController = null
  hasAlignedActiveSegment = false
  following.value = true
  emit('loaded', false)
  segments.value = []
  isLoading.value = false
  loadFailed.value = false
  translationSkipped.value = false

  const caption = captions[Number(selectedCaptionIndex.value)]
  if (!caption) {
    return
  }

  const controller = new AbortController()
  loadController = controller
  isLoading.value = true

  try {
    const url = await getSubtitleRequestUrl(caption.url, store.getters, undefined, undefined, { automatic })
    const response = await fetch(url, { signal: controller.signal })
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`)
    }

    segments.value = parseTranscript(await response.text())
    emit('loaded', segments.value.length > 0)
  } catch (error) {
    // Resolving the URL can still fail after a newer selection aborted this
    // request, which must not mark the newer transcript as failed.
    // A download the user declined, or that the translation skipped, offers to translate instead.
    if (error.name === 'AbortError' || controller.signal.aborted) return
    if (error instanceof TranslationDownloadNotConfirmedError) {
      translationSkipped.value = true
      return
    }
    console.error('Unable to load transcript', error)
    loadFailed.value = true
  } finally {
    if (loadController === controller) {
      loadController = null
      isLoading.value = false
    }
  }
}

watch([() => props.captions, selectedCaptionIndex], loadTranscript, { immediate: true, deep: true })

watch(() => props.offline, offline => {
  if (offline) languageMenuOpen.value = false
})

watch(() => props.captions, async (captions) => {
  if (Number(selectedCaptionIndex.value) >= captions.length) {
    selectedCaptionIndex.value = '0'
  }
  await nextTick()
  if (languageMenu.value) {
    clampOverlayScrollTop(languageMenu.value, languageList.value)
  }
}, { deep: true })

let appliedPreferredCaptionIndex = props.preferredCaptionIndex
watch([() => props.preferredCaptionIndex, () => props.offline], ([index]) => {
  if (props.offline || index === appliedPreferredCaptionIndex) return
  appliedPreferredCaptionIndex = index
  selectedCaptionIndex.value = String(index)
})

watch(() => props.fullscreenOverlay, () => {
  searchOpen.value = false
  searchQuery.value = ''
  languageMenuOpen.value = false
})

watch(normalizedSearchQuery, () => {
  // Search resets the viewport, so resume playback with the same jump as
  // opening the transcript instead of animating from the top.
  hasAlignedActiveSegment = false
  following.value = true
  if (segmentList.value != null) {
    restoreOverlayScrollTop(segmentList.value, 0)
  }
})

watch(segmentList, (list) => {
  segmentResizeObserver?.disconnect()
  segmentResizeObserver = null

  if (list) {
    segmentResizeObserver = new ResizeObserver(handleSegmentListResize)
    segmentResizeObserver.observe(list)
    segmentResizeObserver.observe(segmentContent.value)
    nextTick(updateTranscriptFadeState)
  }
}, { flush: 'post' })

watch(filteredSegments, () => nextTick(updateTranscriptFadeState))

watch(activeSegmentIndex, async () => {
  await nextTick()
  scrollToActiveSegment()
})

function scrollToActiveSegment() {
  const index = activeSegmentIndex.value
  if (index < 0 || normalizedSearchQuery.value !== '' || !following.value) {
    return
  }

  const list = segmentList.value
  const activeSegment = list?.querySelector(`[data-segment-index="${index}"]`)
  // A background tab keeps its layout without rendering it, and measuring it
  // would lay out the hidden tab. The next segment aligns once it shows.
  if (!list || !activeSegment || !isRendered(list)) {
    return
  }

  const top = activeSegment.offsetTop - list.clientHeight / 2 + activeSegment.clientHeight / 2
  // The first alignment jumps while the panel appears. Scrolling there would
  // mount rows on every frame of the sidebar animation. A distant segment,
  // such as after scrolling away by hand, jumps for the same reason.
  if (hasAlignedActiveSegment && Math.abs(top - list.scrollTop) <= list.clientHeight && !isReducedMotionEnabled()) {
    list.scrollTo({ top, behavior: 'smooth' })
  } else {
    list.scrollTop = top
  }
  hasAlignedActiveSegment = true
}

/** @param {boolean} hadFocus */
async function syncToActiveSegment(hadFocus) {
  following.value = true
  // Measure without the sync button's room below the last segment.
  await nextTick()
  scrollToActiveSegment()
  // The button goes away, so keep focus in the list rather than losing it to
  // the page.
  if (hadFocus) {
    segmentList.value
      ?.querySelector(`[data-segment-index="${activeSegmentIndex.value}"]`)
      ?.focus({ preventScroll: true })
  }
}

/** @param {number} start */
function playSegment(start) {
  following.value = true
  emit('timestamp-event', start)
}

function handleSegmentListResize() {
  updateTranscriptFadeState()
  // Nothing is left to scroll away from, so there is nothing to sync back to.
  if (!following.value && segmentList.value && isRendered(segmentList.value) && !canScroll()) {
    following.value = true
  }
}

onBeforeUnmount(() => {
  emit('loaded', false)
  loadController?.abort()
  segmentResizeObserver?.disconnect()
})

// Docks and phone sheets keep the header in one row. When the title does not
// fit beside every action, its icon hides (level 1), then Copy and Save move
// into a More menu (level 2), then the language too (level 3). Only then does
// the title truncate.
const oneRowHeader = computed(() => props.fullscreenOverlay || !!phonePanelHeader?.value)
const headerOverflowLevel = ref(0)
const transcriptHeader = useTemplateRef('transcriptHeader')
const titleLabel = useTemplateRef('titleLabel')

function fitHeader() {
  const header = transcriptHeader.value
  const label = titleLabel.value
  if (!header || !label) return
  if (!oneRowHeader.value) {
    delete header.dataset.overflow
    headerOverflowLevel.value = 0
    return
  }
  if (!isRendered(header)) return
  // Compare unrounded widths, as a fractional overflow already shows an
  // ellipsis. The tolerance only absorbs float noise from zoom and transforms.
  const text = document.createRange()
  text.selectNodeContents(label)
  const maxLevel = props.captions.length === 0 ? 1 : props.captions.length > 1 ? 3 : 2
  let level = 0
  for (; level < maxLevel; level++) {
    header.dataset.overflow = String(level)
    if (text.getBoundingClientRect().width - label.getBoundingClientRect().width < 0.001) break
  }
  header.dataset.overflow = String(level)
  headerOverflowLevel.value = level
  if (level === 3) languageMenuOpen.value = false
}

// Only the header and its icon are observed, as fitting never resizes the
// header, and icon packs can render the icon after it.
const headerResizeObserver = new ResizeObserver(fitHeader)
watch(transcriptHeader, (header) => {
  headerResizeObserver.disconnect()
  if (!header) return
  headerResizeObserver.observe(header)
  const icon = header.querySelector('.transcriptTitleIcon')
  if (icon) headerResizeObserver.observe(icon)
}, { flush: 'post' })
watch([
  oneRowHeader, () => props.captions.length, locale, () => store.getters.getAppFont
], fitHeader, { flush: 'post' })
// A web font that finishes loading changes the title width, not the header's.
document.fonts.addEventListener('loadingdone', fitHeader)
onBeforeUnmount(() => {
  headerResizeObserver.disconnect()
  document.fonts.removeEventListener('loadingdone', fitHeader)
})

const headerMenuItems = computed(() => {
  const canExport = !isLoading.value && segments.value.length > 0
  return [
    ...headerOverflowLevel.value < 3
      ? []
      : [{
          label: t('Video.Transcript.Language'),
          icon: ['fas', 'language'],
          enabled: !props.offline,
          submenu: props.captions.map((caption, index) => {
            const selected = selectedCaptionIndex.value === String(index)
            return {
              type: 'radio',
              label: caption.label,
              // Phone sheets mark the selected row only by its icon.
              icon: ['fas', selected ? 'check' : 'closed-captioning'],
              checked: selected,
              enabled: !props.offline,
              run: () => selectCaptionLanguage(index)
            }
          })
        }],
    { label: t('Copy'), icon: ['fas', 'copy'], enabled: canExport, run: copyTranscript },
    { label: t('Video.Transcript.Save'), icon: ['fas', 'download'], enabled: canExport, run: saveTranscript },
  ]
})

/** @param {HTMLElement} button */
function openHeaderMenu(button) {
  languageMenuOpen.value = false
  openButtonMenu(button, headerMenuItems, t('More'))
}

function formatTimestamp(seconds) {
  return formatDurationAsTimestamp(Math.floor(seconds))
}

async function toggleTranscriptSearch() {
  searchOpen.value = !searchOpen.value
  if (!searchOpen.value) {
    searchQuery.value = ''
  } else {
    await nextTick()
    searchInput.value?.focus()
  }
}

function updateTranscriptFadeState() {
  const list = segmentList.value
  if (!list) {
    transcriptFadeTop.value = false
    transcriptFadeBottom.value = false
    return
  }
  if (!isRendered(list)) return

  transcriptFadeTop.value = list.scrollTop > 1
  transcriptFadeBottom.value = list.scrollTop + list.clientHeight < list.scrollHeight - 1
}

function selectCaptionLanguage(index) {
  if (props.offline) return
  loadRequestedByUser ||= selectedCaptionIndex.value !== String(index)
  selectedCaptionIndex.value = String(index)
  languageMenuOpen.value = false
}

function handleHeaderActionsFocusout(event) {
  if (!event.currentTarget.contains(event.relatedTarget)) {
    languageMenuOpen.value = false
  }
}

function transcriptText() {
  return segments.value
    .map(segment => `${segment.timestamp} ${segment.text}`)
    .join('\n')
}

async function copyTranscript() {
  await copyToClipboard(transcriptText(), {
    messageOnSuccess: t('Video.Transcript.Copied')
  })
}

async function saveTranscript() {
  const safeTitle = (props.videoTitle || t('Video.Transcript.Title'))
    .replaceAll(/[\\/:*?"<>|]/g, '_')

  try {
    const saved = await writeFileWithPicker(
      `${safeTitle} - transcript.txt`,
      transcriptText(),
      t('Video.Transcript.Text File'),
      'text/plain',
      '.txt',
      'video-transcript-export',
      'downloads'
    )

    if (saved) {
      showToast({ message: t('Video.Transcript.Saved'), icon: ['fas', 'floppy-disk'] })
    }
  } catch (error) {
    console.error('Unable to save transcript', error)
    showToast({
      message: `${t('Video.Transcript.Save Error')}: ${error}`,
      time: 5000,
      icon: ['fas', 'circle-exclamation'],
    })
  }
}

/**
 * @param {string} transcript
 * @returns {{ index: number, start: number, end: number, text: string, activeUntil: number, timestamp: string }[]}
 */
function parseTranscript(transcript) {
  const blocks = transcript.replaceAll('\r', '').replace(/^\uFEFF/, '').split(/\n{2,}/)
  const parsedSegments = []

  for (const block of blocks) {
    const lines = block.split('\n')
    const timingIndex = lines.findIndex(line => line.includes('-->'))
    if (timingIndex === -1) {
      continue
    }

    const timestamps = lines[timingIndex].match(
      /((?:\d+:)?\d{2}:\d{2}[.,]\d{3})\s+-->\s+((?:\d+:)?\d{2}:\d{2}[.,]\d{3})/
    )
    if (!timestamps) {
      continue
    }

    const cueText = lines.slice(timingIndex + 1).join('\n')

    parsedSegments.push({
      start: parseTimestamp(timestamps[1]),
      end: parseTimestamp(timestamps[2]),
      text: cleanCaptionText(cueText),
      hasInlineTimestamps: /<(?:\d+:)?\d{2}:\d{2}[.,]\d{3}>/.test(cueText),
      // Colored by classes or font tags, such as YouTube's styled captions
      colored: /<(?:c\.|font\b)/i.test(cueText)
    })
  }

  parsedSegments.sort((a, b) => a.start - b.start)
  const segments = parsedSegments.some(segment => segment.hasInlineTimestamps)
    ? normalizeRollingCaptions(parsedSegments)
    : mergeRepeatedSegments(parsedSegments.filter(segment => segment.text !== ''))

  let activeUntil = Number.NEGATIVE_INFINITY
  return segments.map(({ start, end, text }, index) => {
    activeUntil = Math.max(activeUntil, end)
    // Formatted once here instead of on every render of every row.
    return { index, start, end, text, activeUntil, timestamp: formatTimestamp(start) }
  })
}

/**
 * Styled captions, such as YouTube's karaoke captions, repeat a line in a new
 * cue for each change of its colors. A colored line that follows or overlaps
 * the same colored line is one segment, while plain lines said twice stay two.
 * @param {{ start: number, end: number, text: string, colored: boolean }[]} segments sorted by their start
 * @returns {{ start: number, end: number, text: string, colored: boolean }[]}
 */
function mergeRepeatedSegments(segments) {
  /** @type {Map<string, { start: number, end: number, text: string, colored: boolean }>} */
  const latest = new Map()
  const merged = []
  for (const segment of segments) {
    if (!segment.colored) {
      merged.push(segment)
      continue
    }
    const previous = latest.get(segment.text)
    // Within a frame of each other, as cue times are rounded
    if (previous && segment.start <= previous.end + 0.05) {
      previous.end = Math.max(previous.end, segment.end)
      continue
    }
    const copy = { ...segment }
    latest.set(segment.text, copy)
    merged.push(copy)
  }
  return merged
}

/**
 * YouTube's auto-generated VTT alternates rolling karaoke cues with short
 * committed cues. Keep only the text added by each cue to avoid duplicates.
 * @param {{ start: number, end: number, text: string }[]} segments
 * @returns {{ start: number, end: number, text: string }[]}
 */
function normalizeRollingCaptions(segments) {
  const normalized = []
  let previousText = ''

  for (const segment of segments) {
    const text = removeOverlappingPrefix(previousText, segment.text)
    previousText = segment.text

    if (text !== '') {
      normalized.push({ ...segment, text })
    }
  }

  return normalized.map((segment, index) => ({
    ...segment,
    end: normalized[index + 1]?.start ?? segment.end
  }))
}

function removeOverlappingPrefix(previousText, text) {
  if (previousText === '' || text === '') {
    return text
  }

  const previousWords = previousText.split(' ')
  const words = text.split(' ')
  const maxOverlap = Math.min(previousWords.length, words.length)

  for (let length = maxOverlap; length > 0; length--) {
    const previousStart = previousWords.length - length
    const matches = words.slice(0, length).every((word, index) => (
      word === previousWords[previousStart + index]
    ))

    if (matches) {
      return words.slice(length).join(' ')
    }
  }

  return text
}

function parseTimestamp(timestamp) {
  const parts = timestamp.replace(',', '.').split(':').map(Number)
  const seconds = parts.pop()
  const minutes = parts.pop() ?? 0
  const hours = parts.pop() ?? 0

  return hours * 3600 + minutes * 60 + seconds
}

// The styling tags of WebVTT and SRT cues. They hold no text of their own.
// Quoted attribute values can contain `>`.
const CUE_STYLE_TAG = /<\/?(?:[bciu]|v|lang|ruby|rt|font)(?:[\s.](?:[^<>"']|"[^"]*"|'[^']*')*)?>/gi

function cleanCaptionText(text) {
  const markup = text
    .replaceAll(/<(?:\d+:)?\d{2}:\d{2}[.,]\d{3}>/g, '')
    .replaceAll(/<br\s*\/?>/gi, '\n')
  // Most cues, including all of YouTube's, are plain text once their styling
  // tags are gone. Parsing a document for each of the thousands of cues in a
  // long video blocked the page for a noticeable time.
  let plainText = markup.replaceAll(CUE_STYLE_TAG, '')
  if (/[<&]/.test(plainText)) {
    // Captions can come from any site. An inert document neither loads images
    // nor runs handlers from markup in the cue text.
    plainText = new DOMParser().parseFromString(markup, 'text/html').body.textContent
  }
  return plainText.replaceAll(/\s*\n\s*/g, ' ').replaceAll(/\s+/g, ' ').trim()
}
</script>

<style scoped src="./WatchVideoTranscript.css" />
