<template>
  <Teleport :to="teleportTarget">
    <ModalLeaveTransition>
      <div
        class="commandPaletteBackdrop"
        @pointerdown.self.stop
        @click.self.stop="close"
        @keydown.esc="close"
      >
        <section
          class="commandPalette"
          role="dialog"
          aria-modal="true"
          :aria-label="t('CommandPalette.Title')"
          @keydown="handleDialogKeydown"
        >
          <header class="commandPaletteHeader">
            <label class="commandPaletteSearch">
              <FtIcon
                :icon="['fas', 'magnifying-glass']"
                aria-hidden="true"
              />
              <input
                ref="inputRef"
                v-model="query"
                type="search"
                role="combobox"
                autocomplete="off"
                :placeholder="t('CommandPalette.Search Placeholder')"
                :aria-label="t('CommandPalette.Search Label')"
                aria-autocomplete="list"
                aria-haspopup="listbox"
                :aria-expanded="displayedCommands.length > 0"
                :aria-controls="listId"
                :aria-activedescendant="activeOptionId"
                :aria-describedby="statusId"
                @keydown.down.prevent="moveSelection(1)"
                @keydown.up.prevent="moveSelection(-1)"
                @keydown.page-down.prevent="moveSelectionByPage(1)"
                @keydown.page-up.prevent="moveSelectionByPage(-1)"
                @keydown.home="selectBoundaryByKey($event, 0)"
                @keydown.end="selectBoundaryByKey($event, displayedCommands.length - 1)"
                @keydown.enter.prevent="runSelectedCommand"
              >
            </label>
            <button
              ref="closeButtonRef"
              type="button"
              class="commandPaletteClose"
              :aria-label="t('Close')"
              :title="t('Close')"
              @click="close"
            >
              <FtIcon
                :icon="['fas', 'xmark']"
                aria-hidden="true"
              />
            </button>
          </header>

          <div
            ref="resultsRef"
            v-overlay-scrollbars
            class="commandPaletteResults"
            @scroll.passive="scheduleWindowUpdate"
          >
            <div
              :id="listId"
              ref="resultsContentRef"
              class="commandPaletteResultsContent"
              role="listbox"
              :aria-label="t('CommandPalette.Results')"
              :aria-busy="resultsPending"
            >
              <template v-if="displayedCommands.length > 0">
                <div
                  ref="spacerBeforeRef"
                  :style="{ blockSize: `${renderStart * rowExtent}px` }"
                  aria-hidden="true"
                />
                <div
                  v-for="group in groupedCommands"
                  :key="group.name"
                  class="commandPaletteGroup"
                  role="group"
                  :aria-label="group.name"
                >
                  <h3 aria-hidden="true">
                    {{ group.name }}
                  </h3>
                  <div
                    v-for="command in group.commands"
                    :id="optionId(command)"
                    :key="command.id"
                    class="commandPaletteOption"
                    :class="{
                      selected: command.id === selectedCommand?.id,
                      disabled: command.disabledReason
                    }"
                    role="option"
                    tabindex="-1"
                    :aria-selected="command.id === selectedCommand?.id"
                    :aria-disabled="command.disabledReason ? 'true' : undefined"
                    @pointermove="selectCommand(command)"
                    @click="runCommand(command)"
                    @keydown.enter.prevent="runCommand(command)"
                  >
                    <FtProfileIcon
                      v-if="command.profile"
                      class="commandPaletteOptionProfileIcon"
                      :profile="command.profile"
                      :fallback="command.profileFallback"
                      aria-hidden="true"
                    />
                    <FtRetryImage
                      v-else-if="hasUsableIconUrl(command)"
                      :fallback-icon="command.icon || ['fas', 'circle-user']"
                      class="commandPaletteOptionIconImage"
                      :src="command.iconUrl"
                      alt=""
                      draggable="false"
                      @error="handleIconError(command.iconUrl)"
                    />
                    <FtIcon
                      v-else-if="command.icon"
                      class="commandPaletteOptionIcon"
                      :icon="command.icon"
                      aria-hidden="true"
                    />
                    <span class="commandPaletteOptionText">
                      <span>
                        <template
                          v-for="(segment, index) in highlightedLabel(command)"
                          :key="`${segment.highlighted}-${index}`"
                        >
                          <strong
                            v-if="segment.highlighted"
                            class="commandPaletteOptionMatch"
                          >{{ segment.text }}</strong>
                          <template v-else>{{ segment.text }}</template>
                        </template>
                      </span>
                      <small v-if="command.disabledReason">{{ command.disabledReason }}</small>
                      <small v-else-if="command.detail">{{ command.detail }}</small>
                    </span>
                    <kbd v-if="showShortcuts && command.shortcut">{{ getLocalizedShortcut(command.shortcut) }}</kbd>
                  </div>
                </div>
                <div
                  ref="spacerAfterRef"
                  :style="{ blockSize: `${(displayedCommands.length - renderEnd) * rowExtent}px` }"
                  aria-hidden="true"
                />
              </template>
              <p
                v-else-if="!resultsPending"
                class="commandPaletteEmpty"
              >
                {{ t('CommandPalette.No Results') }}
              </p>
              <FtLoader
                v-if="resultsPending"
                :tab-loading-indicator="false"
                aria-hidden="true"
              />
            </div>
          </div>

          <footer
            v-if="showShortcuts"
            class="commandPaletteFooter"
            aria-hidden="true"
          >
            <span><kbd>{{ t('CommandPalette.Keys.Up') }}</kbd><kbd>{{ t('CommandPalette.Keys.Down') }}</kbd> {{ t('CommandPalette.Move') }}</span>
            <span><kbd>{{ t('Keys.enter') }}</kbd> {{ t('CommandPalette.Run') }}</span>
            <span><kbd>{{ t('CommandPalette.Keys.Escape') }}</kbd> {{ t('Close') }}</span>
          </footer>
          <p
            :id="statusId"
            class="visuallyHidden"
            aria-live="polite"
          >
            {{ resultStatus }}
          </p>
        </section>
      </div>
    </ModalLeaveTransition>
  </Teleport>
</template>

<script setup>
import FtRetryImage from '../FtRetryImage.vue'
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, onBeforeMount, onBeforeUnmount, onMounted, ref, shallowRef, toRaw, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { filterCommandPaletteCommands, highlightCommandText } from '../../helpers/commandPalette'
import { createLibraryVideoIndex, createSubscriptionVideoIndex, hasDownloadSearchChanged, isLocalVideoMutation, searchLocalVideosAsync } from '../../helpers/commandPaletteVideos'
import { findIndexedVideos } from '../../helpers/channelIndex'
import { ModalLeaveTransition } from '../../helpers/modalTransition'
import { restoreOverlayScrollTop, scrollOverlayToEnd } from '../../helpers/overlayScrollbars'
import { getLocalizedShortcut } from '../../helpers/utils'
import { useFullscreenTeleportTarget } from '../../composables/useFullscreenTeleportTarget'
import { useScrollClamp } from '../../composables/useScrollClamp'
import store from '../../store/index'
import FtProfileIcon from '../FtProfileIcon/FtProfileIcon.vue'
import FtLoader from '../FtLoader/FtLoader.vue'
import { lockBodyScroll, unlockBodyScroll } from '../FtPrompt/scrollLock'

const props = defineProps({
  commands: {
    type: Array,
    required: true
  },
  videoSources: {
    type: Object,
    required: true
  },
  showShortcuts: {
    type: Boolean,
    default: true
  }
})

const emit = defineEmits(['close'])
const { locale, t } = useI18n()
const promptId = `command-palette-${useId().replaceAll(':', '')}`
const listId = `command-palette-list-${useId().replaceAll(':', '')}`
const statusId = `command-palette-status-${useId().replaceAll(':', '')}`
const teleportTarget = useFullscreenTeleportTarget(close)
const query = ref('')
const selectedIndex = ref(0)
const inputRef = useTemplateRef('inputRef')
const closeButtonRef = useTemplateRef('closeButtonRef')
const resultsRef = useTemplateRef('resultsRef')
const resultsContentRef = useTemplateRef('resultsContentRef')
const spacerBeforeRef = useTemplateRef('spacerBeforeRef')
const spacerAfterRef = useTemplateRef('spacerAfterRef')
const clampResultsScroll = useScrollClamp(resultsRef, resultsContentRef, { onResize: scheduleWindowUpdate })
const failedIconUrls = ref(new Set())
let lastActiveElement = null
const videoMatches = ref([])
const searchPending = ref(false)
const videoRevision = ref(0)
/** The saved videos of the subscribed channels, read once a search starts */
const subscriptionVideos = shallowRef([])
// Large libraries take seconds to read
const subscriptionVideosPending = ref(false)
const resultsPending = computed(() => searchPending.value || (subscriptionVideosPending.value && query.value.trim() !== ''))
// Reading them parses every saved item of every subscription, which running a
// command or switching tabs doesn't need.
let subscriptionVideosRequested = false
watch(() => query.value.trim() !== '', (searching) => {
  if (!searching || subscriptionVideosRequested) return
  subscriptionVideosRequested = true
  subscriptionVideosPending.value = true
  findIndexedVideos(store.getters.getActiveProfile.subscriptions.map(channel => channel.id))
    .then(videos => {
      subscriptionVideos.value = videos
    })
    .catch(error => console.error(error))
    .finally(() => {
      subscriptionVideosPending.value = false
    })
}, { immediate: true })
const downloadsById = new Map(Object.values(props.videoSources.downloads).map(download => [download.id, download]))
const unsubscribeVideos = store.subscribe(mutation => {
  if (mutation.type === 'upsertYtDlpDownload') {
    const download = mutation.payload
    const changed = hasDownloadSearchChanged(downloadsById.get(download.id), download)
    downloadsById.set(download.id, download)
    if (!changed) return
  } else if (mutation.type === 'removeYtDlpDownload') {
    downloadsById.delete(mutation.payload)
  }
  if (isLocalVideoMutation(mutation.type)) videoRevision.value++
})

// Searches fill these as they go and keep them for the next keystrokes. Store
// mutations provide invalidation; the scan needs no per-record Vue dependency
// tracking. Unwrap the collections without copying the library.
const libraryVideos = computed(() => {
  // Store mutations change the library in place
  // eslint-disable-next-line no-unused-expressions
  videoRevision.value
  const sources = props.videoSources
  return createLibraryVideoIndex({
    ...sources,
    history: toRaw(sources.history),
    playlists: toRaw(sources.playlists),
    downloads: toRaw(sources.downloads),
    queue: toRaw(sources.queue),
  })
})
// Apart from the library, so the arrival of these doesn't restart the library's indexing
const savedVideos = computed(() => createSubscriptionVideoIndex(props.videoSources, subscriptionVideos.value))

watch([query, libraryVideos, savedVideos, locale], async ([search, library, saved, language], previous, onCleanup) => {
  let cancelled = false
  onCleanup(() => { cancelled = true })
  // Searching the same query again, such as when the saved subscription videos
  // load or the library changes, keeps the current matches until the new ones
  // arrive, so the list doesn't shrink and lose its scroll position meanwhile.
  if (search !== previous[0] || language !== previous[3]) videoMatches.value = []
  searchPending.value = false
  if (search.trim() === '') return
  searchPending.value = true
  try {
    const matches = await searchLocalVideosAsync([library, saved], search, language, () => cancelled)
    if (!cancelled) videoMatches.value = matches
  } catch (error) {
    if (!cancelled) videoMatches.value = []
    throw error
  } finally {
    if (!cancelled) searchPending.value = false
  }
}, { immediate: true })

const filteredCommands = computed(() => {
  const matches = filterCommandPaletteCommands([
    ...props.commands, ...videoMatches.value,
  ], query.value, locale.value)
  return query.value.trim() === ''
    ? matches.filter(command => (
        !command.searchOnly && (!command.contextual || !command.disabledReason)
      ))
    : matches
})

function groupCommands(commands) {
  const groups = []
  for (const command of commands) {
    let group = groups.find(candidate => candidate.name === command.group)
    if (!group) {
      group = { name: command.group, commands: [] }
      groups.push(group)
    }
    group.commands.push(command)
  }
  return groups
}
const displayedCommands = computed(() => (
  groupCommands(filteredCommands.value).flatMap(group => group.commands)
))
// A query of a letter or two matches hundreds of commands, and settings,
// playlists, and downloads can make thousands. Only a window of them renders,
// between spacers that keep the scroll range, and it follows the scroll
// position and the selection.
const RESULT_WINDOW = 100
// How close the viewport may come to the window's end before it moves
const RESULT_OVERSCAN_PX = 200
const windowStart = ref(0)
// The average height of a rendered result, group headings included
const rowExtent = ref(52)
const renderStart = computed(() => Math.max(0, Math.min(windowStart.value, displayedCommands.value.length - RESULT_WINDOW)))
const renderEnd = computed(() => Math.min(displayedCommands.value.length, renderStart.value + RESULT_WINDOW))
const groupedCommands = computed(() => groupCommands(displayedCommands.value.slice(renderStart.value, renderEnd.value)))
let windowFrame = 0
function scheduleWindowUpdate() {
  if (windowFrame === 0) windowFrame = requestAnimationFrame(updateWindow)
}
function updateWindow() {
  windowFrame = 0
  const results = resultsRef.value
  const before = spacerBeforeRef.value
  const after = spacerAfterRef.value
  if (!results || !before || !after) return
  const commands = displayedCommands.value
  const start = renderStart.value
  const end = renderEnd.value
  const viewport = results.getBoundingClientRect()
  const top = before.getBoundingClientRect().bottom
  const bottom = after.getBoundingClientRect().top
  if ((start === 0 || top <= viewport.top - RESULT_OVERSCAN_PX) &&
    (end === commands.length || bottom >= viewport.bottom + RESULT_OVERSCAN_PX)) return
  // Keep the result at the top of the viewport where it is, or for a jump into
  // a spacer, where the spacer estimated it.
  let anchorIndex
  let anchorTop
  if (viewport.top < top) {
    anchorIndex = Math.max(0, start - Math.ceil((top - viewport.top) / rowExtent.value))
    anchorTop = top - (start - anchorIndex) * rowExtent.value
  } else if (viewport.top >= bottom) {
    anchorIndex = Math.min(commands.length - 1, end + Math.floor((viewport.top - bottom) / rowExtent.value))
    anchorTop = bottom + (anchorIndex - end) * rowExtent.value
  } else {
    const options = [...results.querySelectorAll('[role="option"]')]
    const position = options.findIndex(element => element.getBoundingClientRect().bottom > viewport.top)
    if (position === -1) return
    anchorIndex = start + position
    anchorTop = options[position].getBoundingClientRect().top
  }
  const rowsInView = Math.ceil(viewport.height / rowExtent.value)
  const nextStart = Math.max(0, Math.min(
    commands.length - RESULT_WINDOW,
    anchorIndex - Math.floor((RESULT_WINDOW - rowsInView) / 2)
  ))
  if (nextStart === start) return
  if (end > start) rowExtent.value = (bottom - top) / (end - start)
  windowStart.value = nextStart
  const anchor = commands[anchorIndex]
  // Estimates can be off, and a list scrolled to its end, such as by dragging
  // the scrollbar there, stays at its end.
  const atEnd = results.scrollTop >= results.scrollHeight - results.clientHeight - 1
  nextTick(() => {
    const element = document.getElementById(optionId(anchor))
    if (atEnd && resultsRef.value) {
      scrollOverlayToEnd(resultsRef.value, resultsContentRef.value)
    } else if (element && resultsRef.value) {
      restoreOverlayScrollTop(resultsRef.value, resultsRef.value.scrollTop + element.getBoundingClientRect().top - anchorTop, resultsContentRef.value)
    }
  })
}
const highlightedLabels = computed(() => {
  const labels = new Map()
  for (const group of groupedCommands.value) {
    for (const command of group.commands) {
      if (!labels.has(command.label)) {
        labels.set(command.label, highlightCommandText(command.label, query.value, locale.value))
      }
    }
  }
  return labels
})
const selectedCommand = computed(() => displayedCommands.value[selectedIndex.value] ?? null)
// Scrolling can move the window away from the selection
const activeOptionId = computed(() => (
  selectedCommand.value && selectedIndex.value >= renderStart.value && selectedIndex.value < renderEnd.value
    ? optionId(selectedCommand.value)
    : undefined
))
// Not announced as no results while there may still be some
const resultStatus = computed(() => resultsPending.value && displayedCommands.value.length === 0
  ? ''
  : t(
      'CommandPalette.Result Count',
      { count: displayedCommands.value.length },
      displayedCommands.value.length
    ))

onBeforeMount(lockBodyScroll)

onMounted(() => {
  lastActiveElement = document.activeElement
  store.commit('addOpenPrompt', promptId)
  nextTick(() => inputRef.value?.focus())
})

onBeforeUnmount(() => {
  unsubscribeVideos()
  cancelAnimationFrame(windowFrame)
  store.commit('removeOpenPrompt', promptId)
  unlockBodyScroll()
  nextTick(() => {
    if (document.activeElement === document.body) lastActiveElement?.focus({ preventScroll: true })
  })
})

// Video IDs are positional within a scan, so a rescan can give a video another
// ID, or its ID to another video
function isSameCommand(command, other) {
  return command.localVideo
    ? other.localVideo === true && command.localVideoKey === other.localVideoKey
    : command.id === other.id
}

watch([query, displayedCommands], async ([search, commands], [previousSearch, previousCommands]) => {
  if (search !== previousSearch) {
    windowStart.value = 0
    selectedIndex.value = 0
    await nextTick()
    if (resultsRef.value) restoreOverlayScrollTop(resultsRef.value, 0)
  } else {
    // Results that change for the same query, such as videos that arrive in
    // the background, keep the selected result and the scroll position. When
    // the selected result is gone, its position stays selected.
    const index = selectedIndex.value
    const previousCommand = previousCommands?.[index]
    const preservedIndex = !previousCommand || (commands[index] && isSameCommand(previousCommand, commands[index]))
      ? index
      : commands.findIndex(command => isSameCommand(previousCommand, command))
    selectedIndex.value = preservedIndex === -1
      ? Math.max(0, Math.min(index, commands.length - 1))
      : preservedIndex
    await nextTick()
  }
  clampResultsScroll()
})

// The keys can move the selection anywhere, such as to the end, and scrolling
// can move the window away from it
function revealSelection() {
  const index = selectedIndex.value
  if (index < renderStart.value) windowStart.value = index
  else if (index >= renderEnd.value) windowStart.value = index - RESULT_WINDOW + 1
  scrollSelectionIntoView()
}

function optionId(command) {
  return `${listId}-${command.id.replaceAll(/[^a-zA-Z0-9_-]/g, '-')}`
}

function highlightedLabel(command) {
  return highlightedLabels.value.get(command.label)
}

function hasUsableIconUrl(command) {
  return command.iconUrl && !failedIconUrls.value.has(command.iconUrl)
}

function handleIconError(iconUrl) {
  failedIconUrls.value = new Set([...failedIconUrls.value, iconUrl])
}

function close() {
  emit('close')
}

function moveSelection(direction) {
  const length = displayedCommands.value.length
  if (length === 0) return
  selectedIndex.value = (selectedIndex.value + direction + length) % length
  revealSelection()
}

/**
 * Moves the selection by about as many results as fit in the list, without
 * wrapping around.
 * @param {-1 | 1} direction
 */
function moveSelectionByPage(direction) {
  const length = displayedCommands.value.length
  if (length === 0) return
  const rows = Math.max(1, Math.floor((resultsRef.value?.clientHeight ?? 0) / rowExtent.value) - 1)
  selectedIndex.value = Math.max(0, Math.min(length - 1, selectedIndex.value + direction * rows))
  revealSelection()
}

function selectBoundary(index) {
  if (displayedCommands.value.length === 0) return
  selectedIndex.value = index
  // Even when already selected, it can be scrolled away
  revealSelection()
}

/**
 * Home and End move the cursor in the search field, and with Ctrl (or
 * Command) select the first or last result.
 * @param {KeyboardEvent} event
 * @param {number} index
 */
function selectBoundaryByKey(event, index) {
  if (!event.ctrlKey && !event.metaKey) return
  event.preventDefault()
  selectBoundary(index)
}

function selectCommand(command) {
  const index = displayedCommands.value.findIndex(candidate => candidate.id === command.id)
  if (index !== -1) selectedIndex.value = index
}

function runSelectedCommand() {
  if (selectedCommand.value) runCommand(selectedCommand.value)
}

function runCommand(command) {
  if (command.disabledReason) return
  close()
  command.run()
}

function scrollSelectionIntoView() {
  nextTick(() => {
    if (!selectedCommand.value) return
    document.getElementById(optionId(selectedCommand.value))?.scrollIntoView({ block: 'nearest' })
  })
}

function handleDialogKeydown(event) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    close()
    return
  }
  if (event.key !== 'Tab') return

  const focusTargets = [inputRef.value, closeButtonRef.value].filter(Boolean)
  const currentIndex = focusTargets.indexOf(document.activeElement)
  const direction = event.shiftKey ? -1 : 1
  const nextIndex = (currentIndex + direction + focusTargets.length) % focusTargets.length
  event.preventDefault()
  focusTargets[nextIndex]?.focus()
}
</script>

<style scoped src="./FtCommandPalette.css" />
