<template>
  <div
    ref="root"
    class="videoSwipeFrame"
    :class="{
      thumbnailSwipeEnabled,
      videoSwipeActive: thumbnailSwipe,
      videoSwipeDragging: thumbnailSwipe && !thumbnailSwipe.settling,
      downloadRowShell: !contentShown && !shellHeight,
      compactRowShell: COMPACT && !contentShown && !shellHeight,
    }"
    :style="!contentShown && shellHeight ? { blockSize: `${shellHeight}px` } : undefined"
    @pointerdown="startThumbnailSwipe"
    @pointermove="moveThumbnailSwipe"
    @pointerup="finishThumbnailSwipe"
    @pointercancel="abortThumbnailSwipe"
    @lostpointercapture.self="abortThumbnailSwipe"
    @focusin="windowed && revealWindowedNeighbors($el)"
  >
    <div
      v-if="contentShown && thumbnailSwipe"
      :key="thumbnailSwipe.direction"
      class="thumbnailSwipeFeedback"
      :class="{
        thumbnailSwipeReady: thumbnailSwipe.ready,
        thumbnailSwipeLeft: thumbnailSwipe.direction === 'left',
        thumbnailSwipeUndo: thumbnailSwipe.action.undo === true,
      }"
      :title="thumbnailSwipe.action.label"
      aria-hidden="true"
    >
      <FtIcon :icon="thumbnailSwipe.action.icon" />
    </div>
    <article
      v-if="contentShown"
      class="downloadRow"
      :class="{ compact: COMPACT }"
    >
      <div class="downloadMain">
        <FtRetryImage
          :src="download.thumbnail || thumbnailPlaceholder"
          sizes="144px"
          class="downloadThumbnail"
          :class="{ downloadedContent: canPlay }"
          alt=""
        />
        <div class="downloadDetails">
          <div class="downloadText">
            <h3 dir="auto">
              {{ download.title }}
            </h3>
            <p
              v-if="download.status === 'completed' && channelName"
              class="downloadChannel"
              dir="auto"
            >
              {{ channelName }}
            </p>
            <p
              v-if="currentVideoText"
              class="downloadCurrentVideo"
              dir="auto"
              :title="currentVideoText"
            >
              {{ currentVideoText }}
            </p>
            <!-- The progress bar announces the status, but not how long it has lasted -->
            <p
              v-if="statusText"
              class="downloadStatus"
            >
              <DownloadStatusText
                :text="statusText"
                :since="activityStart"
                :text-hidden="showsProgress"
              />
            </p>
            <p
              v-if="outputLine"
              class="downloadOutput"
              dir="ltr"
              :title="outputLine"
            >
              {{ outputLine }}
            </p>
            <p
              v-else-if="detailLineShown"
              class="downloadTransfer"
              aria-hidden="true"
            >
              <DownloadStatusText
                v-if="transferText"
                :text="transferText"
              />
            </p>
            <p
              v-if="availabilityText"
              class="downloadAvailability"
              :class="{ missing: download.availability === 'missing' }"
            >
              {{ availabilityText }}
            </p>
          </div>
          <FtLinearProgress
            v-if="showsProgress"
            class="downloadRowProgress"
            :value="progressPercentage"
            :indeterminate="!hasDownloadPercent(download)"
            :aria-label="download.title || t('Downloads.Downloading')"
            :aria-valuetext="progressText"
          />
          <p
            v-if="COMPACT ? compactSummary : summary"
            class="downloadSummary"
          >
            {{ COMPACT ? compactSummary : summary }}
          </p>
          <div class="downloadNotes">
            <DownloadActiveVideos :download="download" />
            <p
              v-if="spaceWarningText"
              class="downloadSpaceWarning"
            >
              {{ spaceWarningText }}
            </p>
            <p
              v-if="hasSkippedPlaylistVideos"
              class="downloadWarning"
            >
              <FtIcon
                :icon="['fas', 'triangle-exclamation']"
                aria-hidden="true"
              />
              {{ t('Downloads.Some Videos Not Downloaded') }}
            </p>
            <p
              v-if="chatMissing"
              class="downloadWarning"
            >
              <FtIcon
                :icon="['fas', 'triangle-exclamation']"
                aria-hidden="true"
              />
              {{ t('Downloads.Chat Not Saved') }}
            </p>
            <p
              v-if="errorText"
              class="downloadError"
              dir="auto"
            >
              {{ errorText }}
            </p>
            <p
              v-if="!COMPACT && download.titleTruncated"
              class="downloadWarning"
            >
              <FtIcon
                :icon="['fas', 'triangle-exclamation']"
                aria-hidden="true"
              />
              {{ t('Downloads.File Name Shortened') }}
            </p>
            <DownloadFailureHint
              v-if="download.status === 'failed' && suggestsYtDlpUpdate(download.errorMessage)"
              :error="download.errorMessage"
            />
            <ul
              v-if="!COMPACT && destinations.length > 0"
              class="destinationList"
            >
              <li
                v-for="destination in destinations"
                :key="destination"
                class="destination"
                dir="auto"
                :title="destination"
              >
                {{ destination }}
              </li>
              <li
                v-if="hiddenDestinationCount > 0"
                class="destination"
              >
                {{ t('Downloads.More Files', { count: hiddenDestinationCount }, hiddenDestinationCount) }}
              </li>
            </ul>
          </div>
        </div>
      </div>
      <div
        v-if="COMPACT"
        class="downloadActions"
      >
        <FtIconButton
          v-if="canStopRecording(download)"
          :title="t('Downloads.Stop Recording')"
          :icon="['fas', 'stop']"
          theme="primary"
          @click="emit('stop')"
        />
        <FtIconButton
          v-else-if="controllable && (paused || !download.live)"
          :title="paused ? t('Downloads.Resume Download') : t('Downloads.Pause Download')"
          :icon="['fas', paused ? 'play' : 'pause']"
          theme="primary"
          @click="paused ? emit('resume') : emit('pause')"
        />
        <FtIconButton
          v-else-if="canRetry && !canPlay"
          :title="t('Downloads.Retry Download')"
          :icon="['fas', 'arrows-rotate']"
          theme="primary"
          :disabled="retrying"
          @click="emit('retry')"
        />
        <FtIconButton
          v-else-if="canPlay"
          :title="t('Downloads.Play Download')"
          :icon="['fas', 'play']"
          theme="primary"
          @click="emit('play')"
        />
        <FtIconButton
          ref="menuButton"
          :title="t('Video.More Options')"
          :icon="['fas', 'ellipsis-vertical']"
          theme="base-no-default"
          :aria-expanded="false"
          @click="openMenu"
        />
      </div>
      <div
        v-else
        class="downloadActions"
      >
        <template v-if="controllable">
          <FtIconButton
            v-if="queuePending"
            :title="t('Downloads.Move Earlier')"
            :icon="['fas', 'arrow-up']"
            theme="secondary"
            :disabled="!canMoveEarlier"
            @click="emit('move', -1)"
          />
          <FtIconButton
            v-if="queuePending"
            :title="t('Downloads.Move Later')"
            :icon="['fas', 'arrow-down']"
            theme="secondary"
            :disabled="!canMoveLater"
            @click="emit('move', 1)"
          />
          <FtIconButton
            v-if="paused"
            :title="t('Downloads.Resume Download')"
            :icon="['fas', 'play']"
            theme="primary"
            @click="emit('resume')"
          />
          <FtIconButton
            v-else-if="canStopRecording(download)"
            :title="t('Downloads.Stop Recording')"
            :icon="['fas', 'stop']"
            theme="primary"
            @click="emit('stop')"
          />
          <FtIconButton
            v-else-if="!download.live"
            :title="t('Downloads.Pause Download')"
            :icon="['fas', 'pause']"
            theme="secondary"
            @click="emit('pause')"
          />
          <FtIconButton
            v-if="hasLog"
            :title="t('Downloads.Log.Show')"
            :icon="['fas', 'terminal']"
            theme="secondary"
            @click="showLog = true"
          />
          <FtIconButton
            :title="t('Downloads.Cancel Download')"
            :icon="['fas', 'xmark']"
            theme="destructive"
            @click="cancelDownload"
          />
        </template>
        <template v-else>
          <FtIconButton
            v-if="canRetry"
            :title="t('Downloads.Retry Download')"
            :icon="['fas', 'arrows-rotate']"
            theme="primary"
            :disabled="retrying"
            @click="emit('retry')"
          />
          <FtIconButton
            v-if="canPlay"
            :title="t('Downloads.Play Download')"
            :icon="['fas', 'play']"
            theme="primary"
            @click="emit('play')"
          />
          <FtIconButton
            v-if="canPlay && !IS_IOS"
            :title="t('Video.Add to Queue')"
            :icon="['fas', 'add-to-queue']"
            theme="secondary"
            @click="emit('queue')"
          />
          <FtIconButton
            v-if="canAccessFiles"
            :title="t('Downloads.Show in Folder')"
            :icon="['fas', 'folder-open']"
            theme="secondary"
            @click="emit('open')"
          />
          <FtIconButton
            v-if="canRemoveFiles"
            :title="t('Downloads.Remove File')"
            :icon="['fas', 'trash']"
            theme="destructive"
            @click="emit('remove')"
          />
          <FtIconButton
            v-if="hasLog"
            :title="t('Downloads.Log.Show')"
            :icon="['fas', 'terminal']"
            theme="secondary"
            @click="showLog = true"
          />
          <FtIconButton
            :title="t('Downloads.Clear From List')"
            :icon="['fas', 'xmark']"
            theme="secondary"
            @click="emit('clear')"
          />
        </template>
      </div>
      <FtPrompt
        v-if="showDetails"
        :label="t('Channel.About.Details')"
        autosize
        fixed-layout
        @click="showDetails = false"
      >
        <div class="downloadMetadata">
          <FtRetryImage
            :src="download.thumbnail || thumbnailPlaceholder"
            sizes="144px"
            class="downloadThumbnail"
            :class="{ downloadedContent: canPlay }"
            alt=""
          />
          <h3 dir="auto">
            {{ download.title }}
          </h3>
          <p
            v-if="channelName"
            dir="auto"
          >
            {{ channelName }}
          </p>
          <p
            v-if="currentVideoText"
            dir="auto"
          >
            {{ currentVideoText }}
          </p>
          <p
            v-if="summary"
            class="downloadSummary"
          >
            {{ summary }}
          </p>
          <p
            v-if="download.titleTruncated"
            class="downloadWarning"
          >
            <FtIcon
              :icon="['fas', 'triangle-exclamation']"
              aria-hidden="true"
            />
            {{ t('Downloads.File Name Shortened') }}
          </p>
          <ul
            v-if="destinations.length > 0"
            class="destinationList"
          >
            <li
              v-for="destination in destinations"
              :key="destination"
              class="destination"
              dir="auto"
              :title="destination"
            >
              {{ destination }}
            </li>
            <li
              v-if="hiddenDestinationCount > 0"
              class="destination"
            >
              {{ t('Downloads.More Files', { count: hiddenDestinationCount }, hiddenDestinationCount) }}
            </li>
          </ul>
        </div>
        <template #footer>
          <FtFlexBox>
            <FtButton
              :label="t('Close')"
              :icon="['fas', 'xmark']"
              @click="showDetails = false"
            />
          </FtFlexBox>
        </template>
      </FtPrompt>
      <DownloadLogPrompt
        v-if="showLog"
        :download="download"
        @close="showLog = false"
      />
    </article>
  </div>
</template>

<script setup>
import FtButton from '../../components/FtButton/FtButton.vue'
import FtFlexBox from '../../components/ft-flex-box/ft-flex-box.vue'
import FtLinearProgress from '../../components/FtLinearProgress/FtLinearProgress.vue'
import FtPrompt from '../../components/FtPrompt/FtPrompt.vue'
import { downloadFormats } from '../../helpers/downloadFilters'
import FtRetryImage from '../../components/FtRetryImage.vue'
import { displayAndroidPath } from '../../helpers/androidStorage'
import { ytDlp } from '../../helpers/ytDlp'
import { FtIcon } from '@opentubex/icons'
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { observeNestedWindowedListItem } from '../../helpers/windowedList'
import { isNextToFocus, onWindowedNeighborFocus, revealWindowedNeighbors } from '../../helpers/windowedNeighbors'
import { useSettingsOverlay } from '../../composables/useSettingsOverlay'
import { useStore } from 'vuex'
import { useThumbnailSwipe } from '../../composables/useThumbnailSwipe'
import { queueSwipeAction, downloadSwipeAction } from '../../helpers/videoSwipeActions'
import { isHistoryEntryWatched } from '../../helpers/history'
import { ERROR_TOAST_ICON, showToast } from '../../helpers/utils'
import { getAnimationSpeedMultiplier } from '../../helpers/animationSpeed'
import { isReducedMotionEnabled } from '../../helpers/reducedMotion'
import { lightHaptic } from '../../helpers/mobileHaptics'
import { useI18n } from 'vue-i18n'
import DownloadFailureHint from '../../components/DownloadFailureHint/DownloadFailureHint.vue'
import DownloadActiveVideos from '../../components/DownloadActiveVideos/DownloadActiveVideos.vue'
import DownloadLogPrompt from '../../components/DownloadLogPrompt/DownloadLogPrompt.vue'
import DownloadStatusText from '../../components/DownloadStatusText/DownloadStatusText.vue'
import FtIconButton from '../../components/FtIconButton/FtIconButton.vue'
import thumbnailPlaceholder from '../../assets/img/thumbnail_placeholder.svg'
import { downloadTemplateName } from '../../helpers/downloadTemplates'
import { formatBytes } from '../../helpers/fileSize'
import { downloadErrorMessage, suggestsYtDlpUpdate } from '../../helpers/downloadErrors'
import { isDownloadPlaybackSupported, downloadQueueVideos, playsDownloadFile } from '../../helpers/downloadPlayback'
import { openButtonMenu } from '../../helpers/buttonMenu'
import { savesTwitchChat } from '../../../ytDlpArguments'
import { recordingStatusText } from '../../helpers/downloadRecording'
import { canStopRecording, downloadActivityStart, downloadActivityText, downloadOutputLine, downloadTransferText, hasDownloadDetailLine, hasDownloadPercent } from '../../helpers/downloadActivity'

// keeps a playlist download from filling the page with one line per video
const MAX_VISIBLE_DESTINATIONS = 3

const props = defineProps({
  download: { type: Object, required: true },
  retrying: { type: Boolean, default: false },
  queuePosition: { type: Number, default: 0 },
  canMoveEarlier: { type: Boolean, default: false },
  canMoveLater: { type: Boolean, default: false },
  /** Far from the viewport, the row keeps only its height, for long lists */
  windowed: { type: Boolean, default: false },
  /** Whether a windowed row can be on screen right away, so it renders with the list */
  firstScreen: { type: Boolean, default: true }
})
const emit = defineEmits(['clear', 'move', 'open', 'pause', 'play', 'queue', 'queue-next', 'remove', 'resume', 'retry', 'share', 'stop'])
const IS_IOS = !!process.env.IS_IOS
// desktop keeps the full rows; phones get compact rows with an actions menu
const COMPACT = !!process.env.IS_CAPACITOR
const { t, locale } = useI18n()
const showDetails = ref(false)
const showLog = ref(false)
const menuButton = useTemplateRef('menuButton')
const paused = computed(() => ['paused', 'pausing'].includes(props.download.status))
const menuItems = computed(() => {
  const items = [{ label: t('Channel.About.Details'), icon: ['fas', 'circle-info'], run: () => { showDetails.value = true } }]
  if (controllable.value) {
    if (queuePending.value) {
      items.push(
        { label: t('Downloads.Move Earlier'), icon: ['fas', 'arrow-up'], enabled: props.canMoveEarlier, run: () => emit('move', -1) },
        { label: t('Downloads.Move Later'), icon: ['fas', 'arrow-down'], enabled: props.canMoveLater, run: () => emit('move', 1) }
      )
    }
    if (hasLog.value) items.push({ label: t('Downloads.Log.Show'), icon: ['fas', 'terminal'], run: () => { showLog.value = true } })
    items.push({ label: t('Downloads.Cancel Download'), icon: ['fas', 'xmark'], run: cancelDownload })
  } else {
    if (canRetry.value && canPlay.value) items.push({ label: t('Downloads.Retry Download'), icon: ['fas', 'arrows-rotate'], enabled: !props.retrying, run: () => emit('retry') })
    if (canPlay.value && !IS_IOS) items.push({ label: t('Video.Add to Queue'), icon: ['fas', 'add-to-queue'], run: () => emit('queue') })
    if (canAccessFiles.value) {
      items.push({ label: t('Downloads.Share'), icon: ['fas', 'share-nodes'], run: () => emit('share') })
      // Android hands the file to another app instead of revealing its folder;
      // iOS can only share files with other apps
      if (!IS_IOS) items.push({ label: t('Downloads.Open With'), icon: ['fas', 'arrow-up-right-from-square'], run: () => emit('open') })
      if (canRemoveFiles.value) items.push({ label: t('Downloads.Remove File'), icon: ['fas', 'trash'], run: () => emit('remove') })
    }
    if (hasLog.value) items.push({ label: t('Downloads.Log.Show'), icon: ['fas', 'terminal'], run: () => { showLog.value = true } })
    items.push({ label: t('Downloads.Clear From List'), icon: ['fas', 'xmark'], run: () => emit('clear') })
  }
  return items.map(item => ({ enabled: true, ...item }))
})
function openMenu() {
  openButtonMenu(menuButton.value.$el.querySelector('button'), menuItems, props.download.title || t('Downloads.Downloading'))
}
function closeMenu() {
  window.dispatchEvent(new CustomEvent('opentubex:close-context-menu', { detail: menuItems }))
}
useSettingsOverlay(closeMenu)
onBeforeUnmount(closeMenu)
const store = useStore()

function getThumbnailSwipeAction(direction) {
  const actionId = direction === 'left' ? store.getters.getThumbnailLeftSwipeAction : store.getters.getThumbnailRightSwipeAction
  if (actionId === 'download') {
    if (!controllable.value && !canAccessFiles.value) return null
    return downloadSwipeAction(props.download, {
      t, cancel: cancelDownload, remove: () => emit('remove'),
    })
  }
  if (!canPlay.value) return null
  const videos = downloadQueueVideos(props.download)
  if (['addToQueue', 'playNext'].includes(actionId) && !IS_IOS) {
    return queueSwipeAction(actionId, videos, store.getters.getWatchQueue, {
      t, commit: store.commit, add: next => next ? emit('queue-next') : emit('queue'),
    })
  }
  if (!['history', 'markAsFullySeen'].includes(actionId) || videos.length === 0) return null
  // A file's own duration, kept apart from the history's, which can change before the swipe runs
  const fileDurations = new Map()
  const entries = videos.map(video => {
    // Media of other sites is known by its address, and its file by its extractor's ID
    const duration = video.lengthSeconds ?? props.download.files.find(file => file.videoId === video.videoId)?.duration
    if (duration != null) fileDurations.set(video.videoId, duration)
    const history = store.getters.getHistoryCacheById[video.videoId]
    const entry = { ...video, ...history, lengthSeconds: duration ?? history?.lengthSeconds }
    delete entry.route
    return entry
  })
  const watched = entries.every(isHistoryEntryWatched)
  const fully = actionId === 'markAsFullySeen'
  if (!watched && fully && entries.some(video => !Number.isFinite(video.lengthSeconds) || video.lengthSeconds <= 0)) return null
  return {
    label: watched ? t('Video.Unmark As Watched') : fully ? t('Video.Mark As Fully Watched') : t('Video.Mark As Watched'),
    icon: ['fas', watched ? 'eye-slash' : fully ? 'flag-checkered' : 'eye'],
    undo: watched,
    run: async () => {
      // Startup may not have read the history yet, and the records keep their details
      try {
        await store.dispatch('ensureHistoryEntries', entries.map(video => video.videoId))
      } catch (error) {
        // Records built without the stored ones would replace their details.
        console.error(error)
        showToast({ message: t('Video.History could not be updated'), icon: ERROR_TOAST_ICON })
        return
      }
      // The videos are independent, so one failed save leaves the others to go on.
      const failed = []
      for (const listed of entries) {
        const history = store.getters.getHistoryCacheById[listed.videoId]
        const video = { ...listed, ...history, lengthSeconds: fileDurations.get(listed.videoId) ?? history?.lengthSeconds }
        // The history read may lack the duration the swipe was offered with.
        if (!watched && fully && !(Number.isFinite(video.lengthSeconds) && video.lengthSeconds > 0)) {
          failed.push(listed.videoId)
          continue
        }
        const saved = watched && store.getters.getWatchedPercentageThreshold === 0
          ? await store.dispatch('removeFromHistory', video.videoId)
          : await store.dispatch('updateHistory', {
              record: {
                ...video,
                isWatched: !watched,
                type: 'video',
                watchProgress: !watched && fully ? video.lengthSeconds : video.watchProgress ?? 0,
                timeWatched: video.timeWatched ?? Date.now(),
              },
              // Marking it fully watched sets the progress even when it already equals the length
              explicitFields: !watched && fully ? ['watchProgress'] : [],
            })
        if (saved === false) failed.push(listed.videoId)
      }
      if (failed.length > 0) {
        console.error('The history could not be updated for', failed)
        showToast({ message: t('Video.History could not be updated'), icon: ERROR_TOAST_ICON })
      }
    },
  }
}

const {
  enabled: thumbnailSwipeEnabled, swipe: thumbnailSwipe,
  startSwipe: startThumbnailSwipe, moveSwipe: moveThumbnailSwipe,
  finishSwipe: finishThumbnailSwipe, abortSwipe: abortThumbnailSwipe, cancelSwipe: cancelThumbnailSwipe,
} = useThumbnailSwipe({
  getAction: getThumbnailSwipeAction,
  cancelHold: () => {},
  suppressClick: () => {},
  getSettleDuration: () => isReducedMotionEnabled() ? 0 : 200 / getAnimationSpeedMultiplier(store.getters.getAnimationSpeed),
  onCommit: action => {
    lightHaptic()
    action.run()
  },
})
watch([() => props.download.id, () => store.getters.getThumbnailLeftSwipeAction, () => store.getters.getThumbnailRightSwipeAction], cancelThumbnailSwipe)

const windowed = props.windowed && process.env.IS_NATIVE
const contentShown = ref(!windowed || props.firstScreen)
const shellHeight = ref(0)
if (windowed) {
  const root = useTemplateRef('root')
  let windowItem = null
  let stopNeighborFocus = null
  // The page scrolls in the settings window's own scroller.
  watch(root, element => {
    windowItem?.dispose()
    windowItem = null
    stopNeighborFocus?.()
    stopNeighborFocus = null
    if (!element) return
    windowItem = observeNestedWindowedListItem(element, {
      mount: () => { contentShown.value = true },
      unmount: height => { shellHeight.value = height; contentShown.value = false },
      isMounted: () => contentShown.value,
      // The details prompt and swipes keep their row.
      isProtected: () => showDetails.value || showLog.value || thumbnailSwipe.value != null ||
        element.contains(document.activeElement) || isNextToFocus(element) ||
        !!element.querySelector('[aria-expanded="true"], [role="dialog"]'),
    })
    stopNeighborFocus = onWindowedNeighborFocus(element, () => { contentShown.value = true })
  }, { flush: 'post' })
  // Availability and size changes change the height of a row that keeps only its old one.
  watch(() => props.download, () => windowItem?.refresh(), { flush: 'post' })
  watch([() => store.getters.getFontSize, () => store.getters.getAppFont], () => windowItem?.remeasure(), { flush: 'post' })
  onBeforeUnmount(() => {
    windowItem?.dispose()
    stopNeighborFocus?.()
  })
}

const inProgress = computed(() => ['preparing', 'downloading', 'processing'].includes(props.download.status))
// A queued download that installs the missing tools is busy too
const showsProgress = computed(() => inProgress.value || (props.download.status === 'queued' && props.download.step === 'setup'))
const activityStart = computed(() => downloadActivityStart(props.download))
const outputLine = computed(() => downloadOutputLine(props.download))
const transferText = computed(() => downloadTransferText(props.download, t, locale.value))
const detailLineShown = computed(() => hasDownloadDetailLine(props.download))
const progressText = computed(() => [statusText.value, transferText.value].filter(Boolean).join(' • '))
// The apps keep logs in memory, so downloads from before they started have none
const hasLog = computed(() => props.download.hasLog === true)
const progressPercentage = computed(() => (
  Number.isFinite(props.download.percent)
    ? Math.min(100, Math.max(0, props.download.percent))
    : 0
))
const controllable = computed(() => ['queued', 'preparing', 'downloading', 'processing', 'pausing', 'paused'].includes(props.download.status))
const queuePending = computed(() => (
  ['queued', 'paused'].includes(props.download.status) && props.download.started !== true
))
// The progress bar restarts for each playlist video, so name the one it belongs to
const currentVideoText = computed(() => {
  const { currentTitle, currentVideoId, playlistIndex, playlistCount, retryPayload } = props.download
  if (!controllable.value || retryPayload?.isPlaylist !== true) return ''
  const videoIds = Array.isArray(retryPayload.videoIds) ? retryPayload.videoIds : []
  const index = playlistIndex || videoIds.indexOf(currentVideoId) + 1
  const count = playlistCount || videoIds.length
  return [
    index > 0 && count > 0 ? t('Downloads.Playlist Video Position', { index, count }) : '',
    currentTitle
  ].filter(Boolean).join(' • ')
})
const canRetry = computed(() => (
  ['failed', 'cancelled'].includes(props.download.status) &&
  (props.download.retryPayload || props.download.videoId || props.download.playlistId)
))
const canAccessFiles = computed(() => (
  (props.download.status === 'completed' || (process.env.IS_CAPACITOR && props.download.status === 'failed')) &&
  props.download.destination &&
  props.download.availability !== 'missing'
))
// Files that the app didn't download are the user's own, so the list only forgets them
const canRemoveFiles = computed(() => canAccessFiles.value && props.download.imported !== true)
const chatMissing = computed(() => props.download.status === 'completed' && props.download.availability !== 'missing' &&
  !props.download.chatFile && savesTwitchChat(props.download.retryPayload))
const canPlay = computed(() => (
  isDownloadPlaybackSupported(props.download) &&
  Array.isArray(props.download.files) &&
  props.download.files.some(file => playsDownloadFile(props.download, file))
))
const modeLabel = computed(() => {
  switch (props.download.mode) {
    case 'video':
      return t('Downloads.Video')
    case 'audio':
      return t('Downloads.Audio')
    case 'subtitles':
      return t('Search Listing.Label.Subtitles')
    default:
      return ''
  }
})
const channelName = computed(() => {
  const authors = [...new Set(props.download.files?.map(file => file.author).filter(Boolean) ?? [])]
  return authors.length === 1 ? authors[0] : ''
})
const compactSummary = computed(() => [
  downloadFormats(props.download).map(format => format.toUpperCase()).join(', ') || modeLabel.value,
  Number.isFinite(props.download.sizeBytes) && props.download.sizeBytes >= 0
    ? formatBytes(props.download.sizeBytes)
    : ''
].filter(Boolean).join(' | '))
const summary = computed(() => {
  const templateName = downloadTemplateName(props.download.template, t)

  return [
    modeLabel.value,
    templateName === '' ? '' : t('Downloads.Template Used', { name: templateName }),
    Number.isFinite(props.download.sizeBytes) && props.download.sizeBytes > 0
      ? formatBytes(props.download.sizeBytes)
      : ''
  ].filter(part => part !== '').join(' • ')
})
// downloads from before the file list was recorded only know their last file
const allDestinations = computed(() => {
  if (Array.isArray(props.download.destinations) && props.download.destinations.length > 0) {
    return props.download.destinations
  }
  return props.download.destination ? [props.download.destination] : []
})
const destinations = computed(() => allDestinations.value.slice(0, MAX_VISIBLE_DESTINATIONS).map(displayAndroidPath))
const hiddenDestinationCount = computed(() => allDestinations.value.length - destinations.value.length)
const availabilityText = computed(() => {
  if (props.download.status !== 'completed') return ''
  if (props.download.availability === 'missing') {
    return t('Downloads.Files Missing', { count: props.download.destinationCount }, props.download.destinationCount)
  }
  if (props.download.availability === 'partial') {
    return t('Downloads.Files Available', {
      available: props.download.availableDestinationCount,
      total: props.download.destinationCount
    })
  }
  return ''
})
// Playlist downloads complete with an error message when yt-dlp skipped videos
const hasSkippedPlaylistVideos = computed(() => props.download.status === 'completed' && !!props.download.errorMessage)
const errorText = computed(() => {
  if ((props.download.status !== 'failed' && !hasSkippedPlaylistVideos.value) || !props.download.errorMessage) return ''
  if (props.download.errorMessage === 'INSUFFICIENT_SPACE') {
    return t('Downloads.Insufficient Disk Space', {
      required: formatBytes(props.download.estimatedSizeBytes),
      available: formatBytes(props.download.availableSpaceBytes)
    })
  }
  return props.download.errorMessage === 'ENOENT'
    ? t('Downloads.yt-dlp Not Found')
    : downloadErrorMessage(props.download.errorMessage, t)
})
const spaceWarningText = computed(() => {
  if (!['queued', 'preparing', 'downloading', 'processing', 'pausing', 'paused'].includes(props.download.status)) return ''
  if (props.download.spaceWarning === 'unknown-estimate' && Number.isFinite(props.download.availableSpaceBytes)) {
    return t('Downloads.Unknown Download Size', { available: formatBytes(props.download.availableSpaceBytes) })
  }
  if (props.download.spaceWarning === 'space-check-unavailable') {
    return t('Downloads.Disk Space Check Unavailable')
  }
  return ''
})
const statusText = computed(() => {
  if (props.download.status === 'downloading' && props.download.live) return recordingStatusText(props.download, t)
  const activity = downloadActivityText(props.download, t)
  if (activity !== '') return activity
  switch (props.download.status) {
    case 'queued':
      if (props.download.waitingFor === 'unmetered') return t('Downloads.Waiting for Unmetered Network')
      if (props.download.waitingFor === 'charging') return t('Downloads.Waiting for Charging')
      return props.queuePosition > 0
        ? t('Downloads.Queued Position', { position: props.queuePosition })
        : t('Downloads.Queued')
    case 'paused':
      return t('Downloads.Paused')
    case 'pausing':
      return t('Downloads.Pausing')
    case 'downloading':
      return t('Downloads.Downloading')
    case 'preparing':
      return t('Downloads.Preparing')
    case 'processing':
      return t('Downloads.Processing')
    case 'completed':
      return ''
    case 'cancelled':
      return ''
    case 'skipped':
      return t('Downloads.Automatic Download Skipped')
    default:
      return t('Downloads.Download Failed')
  }
})
function cancelDownload() {
  ytDlp.ytDlpCancelDownload(props.download.id)
}
</script>

<style scoped src="./Downloads.css" />

<style scoped lang="scss" src="../../components/thumbnailSwipe.scss" />
