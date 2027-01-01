<template>
  <FtPrompt
    :label="downloadLabel"
    :autosize="true"
    fixed-layout
    :content-scrollable="false"
    :card-class="activeDownload === null ? 'downloadPromptCard' : 'downloadPromptCard activeDownloadCard'"
    :inert="showSaveTemplatePrompt"
    @click="close"
  >
    <template #label="{ labelId }">
      <header class="downloadHeader">
        <p class="downloadKind">
          {{ downloadLabel }}
        </p>
        <h2
          :id="labelId"
          class="downloadVideoTitle"
          dir="auto"
        >
          {{ title }}
        </h2>
      </header>
      <section
        v-if="activeDownload === null"
        class="optionSection templateSection fixedTemplateSection"
      >
        <div class="templateControls">
          <FtSelect
            class="fullWidth"
            :placeholder="t('Downloads.Template')"
            :value="displayedTemplate"
            :select-names="templateNames"
            :select-values="templateValues"
            :icon="['fas', 'download']"
            @change="handleTemplateChange"
          />
          <FtIconButton
            v-if="isDirty"
            class="templateActionButton"
            :title="t('Downloads.Save Template')"
            :icon="['fas', 'floppy-disk']"
            theme="secondary"
            @click="openSaveTemplatePrompt"
          />
          <FtIconButton
            v-if="!isDirty && selectedCustomTemplate !== undefined"
            class="templateActionButton"
            :title="t('Downloads.Delete Template')"
            :icon="['fas', 'trash']"
            theme="destructive"
            @click="deleteTemplate"
          />
        </div>
      </section>
    </template>
    <div class="downloadPromptContent">
      <div
        v-if="activeDownload === null"
        ref="optionsScroller"
        v-overlay-scrollbars
        class="downloadOptions"
      >
        <div ref="optionsContent">
          <details
            v-if="selectableVideos.length > 1"
            class="videoSelection"
            @toggle="handleVideoSelectionToggle"
          >
            <summary>{{ t('Downloads.Videos Selected', { selected: selectedVideoCount, total: videoSelectionTotal }) }}</summary>
            <section class="optionSection">
              <DownloadSelectionList
                v-model="selectedVideoPositions"
                :labels="selectableVideos.map(video => `${video.position}. ${video.title || video.videoId}`)"
                :values="selectableVideos.map(video => video.position)"
              />
              <p
                v-if="videosLoading"
                class="selectionNote"
              >
                {{ t('Downloads.Loading Remaining Videos') }}
              </p>
              <p
                v-else-if="moreVideosAvailable"
                class="selectionNote"
              >
                {{ t('Downloads.Unloaded Videos Excluded') }}
              </p>
              <p
                v-if="tooManyVideosSelected"
                class="selectionNote invalidSelection"
              >
                {{ t('Downloads.Too Many Videos Selected', { max: MAX_LOCAL_PLAYLIST_VIDEOS }) }}
              </p>
            </section>
          </details>
          <FtStatusMessage
            v-if="lookupError !== null"
            class="lookupError"
            compact
            role="alert"
            :message="t('Downloads.Details Not Loaded')"
            :description="lookupError"
          >
            <FtRetryButton @click="lookUp(lookupId)" />
          </FtStatusMessage>
          <section class="optionSection optionGrid">
            <FtSelect
              :placeholder="t('Downloads.Media Type')"
              :value="options.mode"
              :select-names="[t('Downloads.Video'), t('Downloads.Audio'), t('Search Listing.Label.Subtitles')]"
              :select-values="['video', 'audio', 'subtitles']"
              :option-icons="[['fas', 'film'], ['fas', 'headphones'], ['fas', 'closed-captioning']]"
              @change="setOption('mode', $event)"
            />
            <FtSelect
              :placeholder="t('Downloads.Maximum Resolution')"
              :value="options.quality"
              :disabled="options.mode !== 'video'"
              :select-names="qualityNames"
              :select-values="qualityValues"
              :loading="loadingSizes && options.mode === 'video'"
              @change="setOption('quality', $event)"
            >
              <template #option="{ label, value }">
                <DownloadSizeOption
                  :label="label"
                  :detail="qualityDetails[value]"
                  :size="options.mode === 'video' ? sizes[value] : null"
                />
              </template>
            </FtSelect>
            <FtSelect
              :placeholder="t('Downloads.Container')"
              :value="options.videoFormat"
              :disabled="options.mode !== 'video'"
              :select-names="[t('Downloads.Automatic'), 'MP4', 'MKV', 'WebM']"
              :select-values="['', 'mp4', 'mkv', 'webm']"
              @change="setOption('videoFormat', $event)"
            >
              <template #option="{ label, value }">
                <DownloadSizeOption
                  :label="label"
                  :detail="value ? '' : automaticContainer"
                />
              </template>
            </FtSelect>
            <FtSelect
              :placeholder="formatLabel"
              :value="selectedCodec"
              :select-names="codecNames"
              :select-values="codecValues"
              :loading="loadingSizes && options.mode === 'audio'"
              @change="setSelectedCodec"
            >
              <template #option="{ label, value }">
                <DownloadSizeOption
                  :label="label"
                  :detail="value ? '' : automaticCodec"
                  :size="options.mode === 'audio' ? sizes[value] : null"
                />
              </template>
            </FtSelect>
            <FtSelect
              v-if="audioTracksShown"
              class="audioTracks"
              :multiple="options.mode === 'video'"
              :icon="['fas', 'headphones']"
              :placeholder="t('Video.Player.Audio Tracks')"
              :empty-label="t('Downloads.Automatic')"
              :disabled="subtitlesOnly || (!lookupPending && audioTracks.length < 2)"
              :loading="lookupPending"
              :value="options.mode === 'video' ? selectedAudioLanguages : selectedAudioLanguages[0]"
              :select-names="audioTrackNames"
              :select-values="audioTrackValues"
              @change="setAudioLanguages"
            />
          </section>

          <details
            :open="advancedOpen"
            class="advancedDownloadOptions"
            @toggle="advancedOpen = $event.target.open"
          >
            <summary>{{ t('Settings.Categories.Advanced') }}</summary>

            <DownloadOptionFields
              :options="options"
              :chat-replay="twitchVod"
              @set-option="setOption"
            >
              <template
                v-if="options.splitChapters && !subtitlesOnly && !isPlaylist"
                #chapters
              >
                <p
                  v-if="chaptersLoading"
                  class="selectionNote"
                >
                  {{ t('Downloads.Activity.Fetching Info') }}
                </p>
                <div
                  v-else-if="chapters.length > 0"
                  class="chapterSelection"
                >
                  <DownloadSelectionList
                    v-model="selectedChapterNumbers"
                    :labels="chapters.map(chapter => `${chapter.number}. ${chapter.title} (${formatDurationAsTimestamp(chapter.start)})`)"
                    :values="chapters.map(chapter => chapter.number)"
                  />
                  <p
                    v-if="chapterDownloads !== null"
                    class="selectionNote"
                  >
                    {{ t('Downloads.Selected Chapters Only') }}
                  </p>
                </div>
              </template>
              <template
                v-if="subtitleLanguageOptions !== null"
                #subtitle-languages
              >
                <FtSelect
                  class="fullWidth subtitleLanguages"
                  multiple
                  searchable
                  :icon="['fas', 'language']"
                  :placeholder="t('Downloads.Subtitle Languages')"
                  :empty-label="subtitleLanguagesEmptyLabel"
                  :disabled="(!subtitlesOnly && !options.includeSubtitles) || (!lookupPending && subtitleLanguageOptions.length === 0)"
                  :loading="lookupPending"
                  :value="selectedSubtitleLanguages"
                  :select-names="subtitleLanguageOptions.map(option => option.label)"
                  :select-values="subtitleLanguageOptions.map(option => option.code)"
                  :option-groups="subtitleLanguageOptions.map(option => option.translation ? 'translations' : 'tracks')"
                  :option-group-labels="{ translations: t('Video.Player.Auto-translate') }"
                  @change="setOption('subtitleLanguages', subtitleLanguagesSelector($event))"
                />
              </template>
            </DownloadOptionFields>
          </details>
        </div>
      </div>

      <div
        v-else
        ref="progressScroller"
        v-overlay-scrollbars
        class="downloadProgress"
      >
        <div
          ref="progressContent"
          class="downloadProgressContent"
        >
          <div class="downloadProgressState">
            <FtLinearProgress
              v-if="downloadInProgress"
              class="downloadProgressBar"
              :value="activeDownload.percent"
              :indeterminate="!hasDownloadPercent(activeDownload)"
              :aria-label="activeDownload.title || t('Downloads.Downloading')"
              :aria-valuetext="progressText"
            />
            <p class="downloadStatusLine">
              <DownloadStatusText
                :text="statusLine"
                :since="activityStart"
              />
            </p>
            <p
              v-if="outputLine"
              class="downloadOutputLine"
              dir="ltr"
              :title="outputLine"
            >
              {{ outputLine }}
            </p>
            <p
              v-else-if="detailLineShown"
              class="downloadTransferLine"
            >
              <DownloadStatusText
                v-if="transferText"
                :text="transferText"
              />
            </p>
          </div>
          <DownloadActiveVideos
            class="downloadActiveVideos"
            :download="activeDownload"
          />
          <p
            v-if="activeDownload.status === 'completed' && activeDownload.errorMessage"
            class="downloadWarning"
          >
            <FtIcon
              :icon="['fas', 'triangle-exclamation']"
            />
            {{ t('Downloads.Some Videos Not Downloaded') }}
          </p>
          <p
            v-if="['failed', 'completed'].includes(activeDownload.status) && activeDownload.errorMessage !== 'ENOENT' && activeDownload.errorMessage"
            class="downloadErrorDetails"
          >
            {{ downloadErrorMessage(activeDownload.errorMessage, t) }}
          </p>
          <p
            v-if="activeDownload.titleTruncated"
            class="downloadWarning"
          >
            <FtIcon
              :icon="['fas', 'triangle-exclamation']"
            />
            {{ t('Downloads.File Name Shortened') }}
          </p>
          <DownloadFailureHint
            v-if="activeDownload.status === 'failed' && suggestsYtDlpUpdate(activeDownload.errorMessage)"
            :error="activeDownload.errorMessage"
          />
        </div>
      </div>
    </div>
    <template #footer>
      <footer
        class="downloadFooter"
        :class="{ activeDownloadFooter: activeDownload !== null }"
      >
        <p class="downloadFolderRow">
          <FtIcon :icon="['fas', 'folder-open']" />
          <span :title="downloadFolderDisplay">{{ downloadFolderDisplay }}</span>
          <FtIconButton
            v-if="activeDownload === null && options.folder !== ''"
            :title="t('Form Inputs.Use Default Path')"
            :icon="['fas', 'xmark']"
            theme="base-no-default"
            @click="setOption('folder', '')"
          />
          <FtButton
            v-if="activeDownload === null"
            type="button"
            class="chooseFolderButton"
            @click="chooseDownloadFolder"
          >
            <FtIcon
              :icon="['fas', 'folder-open']"
            />
            {{ downloadFolderRequired ? t('Downloads.Select Folder') : t('Downloads.Choose Folder') }}
          </FtButton>
        </p>
        <FtButtonGroup>
          <FtButton
            v-if="activeDownload === null"
            :label="t('Downloads.Download')"
            :icon="['fas', 'download']"
            :disabled="starting || downloadFolderRequired || optionsInvalid || !videoSelectionValid || chaptersPending || chapterDownloads?.length === 0"
            @click="startDownload"
          />
          <FtButton
            v-if="activeDownload !== null && canStopRecording(activeDownload)"
            :label="t('Downloads.Stop Recording')"
            :icon="['fas', 'stop']"
            @click="stopRecording"
          />
          <FtButton
            v-if="downloadInProgress"
            :label="t('Downloads.Cancel Download')"
            :icon="['fas', 'circle-xmark']"
            theme="destructive"
            @click="cancelDownload"
          />
          <FtButton
            v-if="activeDownload !== null"
            :label="t('Downloads.Open Downloads')"
            :icon="['fas', 'download']"
            :text-color="null"
            :background-color="null"
            @click="openDownloads"
          />
          <FtButton
            :label="activeDownload === null ? t('Cancel') : t('Close')"
            :icon="['fas', 'xmark']"
            :text-color="null"
            :background-color="null"
            @click="close"
          />
        </FtButtonGroup>
      </footer>
    </template>
  </FtPrompt>
  <FtPrompt
    v-if="showSaveTemplatePrompt"
    autosize
    :label="t('Downloads.Save Template')"
    @click="closeSaveTemplatePrompt"
  >
    <div class="saveTemplatePrompt">
      <FtInput
        ref="templateNameInput"
        :icon="['fas', 'hashtag']"
        :label="t('Downloads.Template Name')"
        :placeholder="t('Form Inputs.Template Name Example')"
        :maxlength="100"
        :show-action-button="false"
        :show-label="true"
        :value="newTemplateName"
        @input="(value) => newTemplateName = value"
        @keydown.enter="saveTemplate"
      />
      <FtButtonGroup>
        <FtButton
          :label="t('Downloads.Save Template')"
          :icon="['fas', 'floppy-disk']"
          theme="primary"
          :disabled="newTemplateName.trim() === '' || optionsInvalid"
          @click="saveTemplate"
        />
        <FtButton
          :label="t('Cancel')"
          :icon="['fas', 'xmark']"
          :text-color="null"
          :background-color="null"
          @click="closeSaveTemplatePrompt"
        />
      </FtButtonGroup>
    </div>
  </FtPrompt>
</template>

<script setup>
import { displayAndroidPath } from '../../helpers/androidStorage'
import { ytDlp } from '../../helpers/ytDlp'
import { DOWNLOADS_NEED_FOLDER, folders } from '../../platform/folders'
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, reactive, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { usePhoneLayout } from '../../composables/usePhoneLayout'
import { useDownloadFormatOptions } from '../../composables/useDownloadFormatOptions'
import { useScrollClamp } from '../../composables/useScrollClamp'
import DownloadSelectionList from './DownloadSelectionList.vue'
import DownloadSizeOption from './DownloadSizeOption.vue'
import DownloadOptionFields from '../DownloadOptionFields/DownloadOptionFields.vue'
import DownloadActiveVideos from '../DownloadActiveVideos/DownloadActiveVideos.vue'
import DownloadFailureHint from '../DownloadFailureHint/DownloadFailureHint.vue'
import DownloadStatusText from '../DownloadStatusText/DownloadStatusText.vue'
import FtButton from '../FtButton/FtButton.vue'
import FtButtonGroup from '../FtButtonGroup/FtButtonGroup.vue'
import FtIconButton from '../FtIconButton/FtIconButton.vue'
import FtInput from '../FtInput/FtInput.vue'
import FtLinearProgress from '../FtLinearProgress/FtLinearProgress.vue'
import FtPrompt from '../FtPrompt/FtPrompt.vue'
import FtRetryButton from '../FtRetryButton.vue'
import FtSelect from '../FtSelect/FtSelect.vue'
import FtStatusMessage from '../FtStatusMessage/FtStatusMessage.vue'
import store from '../../store/index'
import {
  baseDownloadOptions,
  DEFAULT_DOWNLOAD_TEMPLATES,
  getDownloadTemplateOptions,
  invalidDownloadTimes,
  normalizeDownloadOptions,
  parseCustomDownloadTemplates
} from '../../helpers/downloadTemplates'
import { chaptersSizeRange, customArgumentEffects, describeVideoFormat, estimateDownloadSize, listDownloadAudioTracks, selectDownloadContainer, selectDownloadVideo } from '../../helpers/downloadSize'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../helpers/restricted-playback'
import { usesYtDlpCookiesFor } from '../../../ytDlpCookieUses'
import { deleteDownloadTemplate, saveDownloadTemplate } from '../../helpers/saveDownloadTemplates'
import { downloadStartedMessage, findActiveDownload, getRssEpisodeChapters, getRssEpisodeDownloadFields, getTwitchChatDownloadFields, openDownloadsButton } from '../../helpers/templateDownloads'
import { showToast } from '../../helpers/utils'
import { formatDurationAsTimestamp } from '../../helpers/durationFormat'
import { recordingStatusText } from '../../helpers/downloadRecording'
import { canStopRecording, downloadActivityStart, downloadActivityText, downloadOutputLine, downloadTransferText, hasDownloadDetailLine, hasDownloadPercent } from '../../helpers/downloadActivity'
import { downloadErrorMessage, downloadLookupError, downloadStartFailedMessage, suggestsYtDlpUpdate } from '../../helpers/downloadErrors'
import { formatDownloadTimestamp, isSafeDownloadFilenameTemplate, parseDownloadTimestamp, MAX_AUDIO_LANGUAGES, MAX_LOCAL_PLAYLIST_VIDEOS } from '../../../ytDlpArguments'
import { isVideoId } from '../../../sharedUtils.js'
import { parseTwitchVodId } from '../../../twitchUrls'
import { matchSubtitleTracks, subtitleLanguagesSelector } from '../../../ytDlpMetadata'

const props = defineProps({
  videoId: { type: String, default: '' },
  externalUrl: { type: String, default: '' },
  mediaInfo: { type: Object, default: null },
  videoIds: { type: Array, default: () => [] },
  playlistId: { type: String, default: '' },
  playlistKey: { type: String, default: '' },
  isPlaylist: { type: Boolean, default: false },
  // limits how many processes download a remote playlist at the same time
  videoCount: { type: Number, default: 0 },
  title: { type: String, required: true },
  thumbnail: { type: String, default: '' },
  // the loaded videos of a playlist, which can be deselected
  videos: { type: Array, default: () => [] },
  // a YouTube playlist has videos that aren't loaded yet
  moreVideosAvailable: { type: Boolean, default: false },
  videosLoading: { type: Boolean, default: false }
})
const emit = defineEmits(['close', 'select-videos'])
const { t, locale } = useI18n()
const phoneLayout = usePhoneLayout()
const optionsScroller = useTemplateRef('optionsScroller')
const optionsContent = useTemplateRef('optionsContent')
useScrollClamp(optionsScroller, optionsContent)
useScrollClamp(useTemplateRef('progressScroller'), useTemplateRef('progressContent'))
const downloadLabel = computed(() => props.isPlaylist
  ? t('Downloads.Download Playlist')
  : t('Downloads.Download'))

const BASE_OPTIONS = Object.freeze(baseDownloadOptions(locale.value))
const customTemplates = computed(() => parseCustomDownloadTemplates(store.getters.getYtDlpDownloadTemplates))
const storedSelection = store.getters.getYtDlpSelectedTemplate
const selectedTemplate = ref(storedSelection)
const isDirty = ref(false)
const newTemplateName = ref('')
const showSaveTemplatePrompt = ref(false)
const templateNameInput = useTemplateRef('templateNameInput')
const options = reactive({ ...BASE_OPTIONS })

const subtitlesOnly = computed(() => options.mode === 'subtitles')
const twitchVod = computed(() => parseTwitchVodId(props.externalUrl) !== null)
const { formatOptionKey, formatLabel, selectedCodec, codecNames, codecValues } = useDownloadFormatOptions(options)
const optionsInvalid = computed(() => !isSafeDownloadFilenameTemplate(options.filenameTemplate) ||
  Object.values(invalidDownloadTimes(options)).includes(true))
const advancedOpen = ref(false)
watch(phoneLayout, phone => { advancedOpen.value = !phone || optionsInvalid.value }, { immediate: true })
// Opens to show an error, and stays open once it is fixed
watch(optionsInvalid, invalid => { advancedOpen.value ||= invalid })

function getTemplateOptions(value) {
  return getDownloadTemplateOptions(value, customTemplates.value) ?? {}
}

function normalizeOptions(source) {
  return normalizeDownloadOptions(source, BASE_OPTIONS)
}

function optionsMatchTemplate(value) {
  return JSON.stringify(normalizeOptions(options)) ===
    JSON.stringify(normalizeOptions(getTemplateOptions(value)))
}

function findMatchingTemplate() {
  const candidates = [
    selectedTemplate.value,
    ...DEFAULT_DOWNLOAD_TEMPLATES.map(template => template.value),
    ...customTemplates.value.map(template => `template:${template.name}`)
  ]

  return [...new Set(candidates)].find(optionsMatchTemplate)
}

function loadTemplate(value) {
  Object.assign(options, normalizeOptions(getTemplateOptions(value)))
  selectedTemplate.value = value
  isDirty.value = false
}
// The last used custom template can be gone, for example when a download stored it while it was being deleted.
loadTemplate(getDownloadTemplateOptions(storedSelection, customTemplates.value) === null ? 'video:best' : storedSelection)

const selectedCustomTemplate = computed(() => customTemplates.value.find(
  template => `template:${template.name}` === selectedTemplate.value
))
const displayedTemplate = computed(() => isDirty.value ? 'unsaved' : selectedTemplate.value)
const templateNames = computed(() => [
  ...DEFAULT_DOWNLOAD_TEMPLATES.map(template => template.label(t)),
  ...customTemplates.value.map(template => template.name),
  ...(isDirty.value ? [t('Downloads.Unsaved')] : [])
])
const templateValues = computed(() => [
  ...DEFAULT_DOWNLOAD_TEMPLATES.map(template => template.value),
  ...customTemplates.value.map(template => `template:${template.name}`),
  ...(isDirty.value ? ['unsaved'] : [])
])

function handleTemplateChange(value) {
  if (value !== 'unsaved') {
    loadTemplate(value)
    store.dispatch('updateYtDlpSelectedTemplate', value)
  }
}
function setOption(key, value) {
  options[key] = value
  const matchingTemplate = findMatchingTemplate()
  if (matchingTemplate !== undefined) {
    selectedTemplate.value = matchingTemplate
    isDirty.value = false
    store.dispatch('updateYtDlpSelectedTemplate', matchingTemplate)
  } else {
    isDirty.value = true
  }
}
function setSelectedCodec(value) {
  setOption(formatOptionKey.value, value)
}
let savingTemplate = false
async function saveTemplate() {
  const name = newTemplateName.value.trim()
  if (name === '' || optionsInvalid.value || savingTemplate) return
  savingTemplate = true
  const outcome = await saveDownloadTemplate({ name, options: normalizeOptions(options) }, name === selectedCustomTemplate.value?.name ? name : '')
  savingTemplate = false
  if (outcome !== 'saved') {
    showToast({
      message: outcome === 'taken' ? t('Downloads.Template Name Exists', { name }) : t('Settings.Data Settings.Unable to write file'),
      icon: ['fas', 'circle-exclamation']
    })
    return
  }
  const value = `template:${name}`
  // The user can have changed the options or the name meanwhile
  if (optionsMatchTemplate(value)) {
    store.dispatch('updateYtDlpSelectedTemplate', value)
    selectedTemplate.value = value
    isDirty.value = false
  } else if (selectedTemplate.value === value) {
    isDirty.value = true
  }
  if (newTemplateName.value.trim() === name) closeSaveTemplatePrompt()
  showToast({ message: t('Downloads.Template Saved', { name }), icon: ['fas', 'floppy-disk'] })
}
function openSaveTemplatePrompt() {
  newTemplateName.value = selectedCustomTemplate.value?.name ?? ''
  showSaveTemplatePrompt.value = true
  nextTick(() => templateNameInput.value?.select())
}
function closeSaveTemplatePrompt() {
  showSaveTemplatePrompt.value = false
  newTemplateName.value = ''
}
async function deleteTemplate() {
  if (!selectedCustomTemplate.value || savingTemplate) return
  const { name } = selectedCustomTemplate.value
  const optionsBefore = JSON.stringify(normalizeOptions(options))
  savingTemplate = true
  const deleted = await deleteDownloadTemplate(name)
  savingTemplate = false
  if (!deleted) {
    showToast({ message: t('Settings.Data Settings.Unable to write file'), icon: ['fas', 'circle-exclamation'] })
    return
  }
  if (selectedTemplate.value !== `template:${name}`) return
  if (JSON.stringify(normalizeOptions(options)) === optionsBefore) {
    loadTemplate('video:best')
  } else {
    // The user changed the options meanwhile, which stay without the template
    selectedTemplate.value = 'video:best'
    isDirty.value = true
  }
}

// Positions start at 1, like the file names' playlist index. Videos of YouTube playlists keep
// their index, which counts the entries the playlist page leaves out.
const selectableVideos = computed(() => props.isPlaylist
  ? props.videos.map((video, index) => {
      const position = props.playlistId !== '' && Number.isSafeInteger(video.index) && video.index >= 0 ? video.index + 1 : index + 1
      // Positions change with the user's own playlists, whose entries have an ID, and with the
      // order of a mix, whose videos have an index
      return { videoId: video.videoId, title: video.title, position, id: video.playlistItemId ?? video.index ?? position }
    })
      .filter(video => typeof video.videoId === 'string' && video.videoId !== '')
  : [])
// New pages of a YouTube playlist load as selected, so remember the deselected videos
const deselectedVideos = ref(new Set())
const selectedVideos = computed(() => selectableVideos.value.filter(video => !deselectedVideos.value.has(video.id)))
const partialVideoSelection = computed(() => selectedVideos.value.length < selectableVideos.value.length)
const selectedVideoPositions = computed({
  get: () => selectedVideos.value.map(video => video.position),
  set: (positions) => {
    const selected = new Set(positions)
    deselectedVideos.value = new Set(selectableVideos.value
      .filter(video => !selected.has(video.position)).map(video => video.id))
  }
})
// Selecting every video downloads the whole playlist, including videos that aren't loaded yet
const videoSelectionTotal = computed(() => Math.max(selectableVideos.value.length, props.videoCount))
const selectedVideoCount = computed(() => partialVideoSelection.value ? selectedVideos.value.length : videoSelectionTotal.value)
// A whole YouTube playlist downloads by its own ID, the user's own playlists by the IDs of their videos
const tooManyVideosSelected = computed(() =>
  (partialVideoSelection.value ? selectedVideos.value.length : props.videoIds.length) > MAX_LOCAL_PLAYLIST_VIDEOS)
const videoSelectionValid = computed(() => !tooManyVideosSelected.value &&
  (!partialVideoSelection.value || (selectedVideos.value.length > 0 && !props.videosLoading)))
function handleVideoSelectionToggle(event) {
  if (event.target.open) emit('select-videos')
}

const runningDownload = findActiveDownload(store.getters.getYtDlpDownloads, props)
const downloadId = ref(runningDownload?.id ?? null)
const qualities = ['', '2160', '1440', '1080', '720', '480', '360']
// The lookup lists the sizes and subtitle languages of a single video
const canLookUp = computed(() => downloadId.value === null && !props.isPlaylist)
const argumentEffects = computed(() => customArgumentEffects([store.getters.getYtDlpDownloadCustomArgs, options.customArgs]))
const canEstimate = computed(() => canLookUp.value && !subtitlesOnly.value && !argumentEffects.value.streams)
const lookup = shallowRef(null)
const lookupPending = computed(() => props.mediaInfo === null && lookup.value?.pending === true)
const loadingSizes = computed(() => canEstimate.value && lookupPending.value)
const lookupId = computed(() => props.externalUrl || (isVideoId(props.videoId) ? props.videoId : ''))
const lookupError = computed(() => props.mediaInfo !== null || lookup.value === null || lookup.value.pending
  ? null
  : downloadLookupError(lookup.value.info, t))
// The page of external media supplies the formats that it loaded
watch([lookupId, () => canLookUp.value && props.mediaInfo === null], ([id, enabled]) => {
  if (lookup.value?.id === id) return
  lookup.value = null
  if (enabled && id !== '') lookUp(id)
}, { immediate: true })

async function lookUp(id) {
  const request = { id, pending: true }
  lookup.value = request
  // Downloads of external media never use the cookies
  const useCookies = !props.externalUrl && usesYtDlpCookiesFor(store.getters.getYtDlpCookieUses, 'downloads') &&
    hasConfiguredRestrictedPlaybackAuthentication(store.getters)
  try {
    const info = await ytDlp.ytDlpGetPlaybackInfo(id, useCookies, true, false, false, true)
    if (lookup.value === request) lookup.value = { id, info }
  } catch {
    if (lookup.value === request) lookup.value = { id, info: null }
  }
}

const playbackInfo = computed(() => canEstimate.value ? props.mediaInfo ?? lookup.value?.info : null)
// The options that pick the streams, including the audio tracks
const streamOptions = computed(() => ({
  ...normalizeOptions(options),
  externalUrl: props.externalUrl,
  audioLanguages: requestedAudioLanguages.value,
  ...(chapterDownloads.value === null ? {} : chaptersSizeRange(chapterDownloads.value, playbackInfo.value?.duration))
}))
// The video stream each maximum resolution picks, as far as the formats tell
const qualityVideos = computed(() => {
  if (options.mode !== 'video' || !playbackInfo.value) return {}
  return Object.fromEntries(qualities.map(quality => [quality, selectDownloadVideo(playbackInfo.value, streamOptions.value, quality)]))
})
// Caps that pick the same stream offer one choice, so list it once: as the
// selected cap, or else the lowest one. Formats the video lacks drop out.
const qualityChoices = computed(() => qualities.filter((quality) => {
  const video = qualityVideos.value[quality]
  if (!quality || !video) return true
  const group = qualities.filter(other => other && qualityVideos.value[other] === video)
  return group.includes(options.quality) ? quality === options.quality : quality === group.at(-1)
}).map((quality) => {
  const video = qualityVideos.value[quality]
  const name = video ? describeVideoFormat(video).quality : ''
  return quality
    ? { value: quality, name: name || `${quality}p`, detail: '' }
    : { value: quality, name: t('Downloads.Best Available'), detail: name }
}))
const qualityNames = computed(() => qualityChoices.value.map(choice => choice.name))
const qualityValues = computed(() => qualityChoices.value.map(choice => choice.value))
const qualityDetails = computed(() => Object.fromEntries(qualityChoices.value.map(choice => [choice.value, choice.detail])))
// The codec Automatic picks at the chosen resolution
const automaticCodec = computed(() => {
  if (options.mode !== 'video' || !playbackInfo.value) return ''
  const video = selectDownloadVideo(playbackInfo.value, { ...streamOptions.value, videoCodec: '' }, options.quality)
  return video ? describeVideoFormat(video).codec : ''
})
const automaticContainer = computed(() => playbackInfo.value && !argumentEffects.value.container
  ? selectDownloadContainer(playbackInfo.value, { ...streamOptions.value, videoFormat: '' }, options.quality)
  : '')

// The chapters that the download can split off, cut to the time range. yt-dlp can only split
// whole media at all of them, so any other choice downloads each chapter as a section.
const timeRange = computed(() => {
  const { startTime, endTime } = normalizeOptions(options)
  return { start: parseDownloadTimestamp(startTime), end: parseDownloadTimestamp(endTime) }
})
const mediaChapters = computed(() => canLookUp.value
  ? (props.mediaInfo ?? lookup.value?.info)?.externalMetadata?.chapters ?? []
  : [])
const splitsChapters = computed(() => options.splitChapters && !subtitlesOnly.value && canLookUp.value)
/** The chapters that only the feed of a podcast episode lists, null until they are needed */
const feedChapters = shallowRef(null)
watch(() => splitsChapters.value && props.externalUrl !== '' && !lookupPending.value && mediaChapters.value.length === 0, async (needed) => {
  if (!needed || feedChapters.value !== null) return
  feedChapters.value = { pending: true, chapters: [] }
  const chapters = await getRssEpisodeChapters(props.externalUrl, (props.mediaInfo ?? lookup.value?.info)?.duration)
  feedChapters.value = { pending: false, chapters }
}, { immediate: true })
const chaptersLoading = computed(() => lookupPending.value || feedChapters.value?.pending === true)
const chaptersFromFeed = computed(() => mediaChapters.value.length === 0 || props.mediaInfo?.externalMetadata?.chaptersFromFeed === true)
const chapters = computed(() => {
  const start = timeRange.value.start ?? 0
  const end = timeRange.value.end ?? Infinity
  const duration = (props.mediaInfo ?? lookup.value?.info)?.duration ?? Infinity
  const listed = mediaChapters.value.length > 0 ? mediaChapters.value : feedChapters.value?.chapters ?? []
  return listed.map((chapter, index) => ({
    number: index + 1,
    title: chapter.title,
    start: Math.max(start, chapter.startSeconds),
    // The length that a feed states can be shorter than the file
    end: Math.min(end, chaptersFromFeed.value && index === listed.length - 1 ? Infinity : chapter.endSeconds ?? duration)
  })).filter(chapter => chapter.start < chapter.end)
})
const deselectedChapterNumbers = ref(new Set())
const selectedChapterNumbers = computed({
  get: () => chapters.value.map(chapter => chapter.number).filter(number => !deselectedChapterNumbers.value.has(number)),
  set: (numbers) => {
    const listed = chapters.value.map(chapter => chapter.number)
    // Keeps the choice for chapters that the time range hides
    deselectedChapterNumbers.value = new Set([...deselectedChapterNumbers.value].filter(number => !listed.includes(number))
      .concat(listed.filter(number => !numbers.includes(number))))
  }
})
// A time range, or an episode whose chapters only its feed knows, is only split once they are known
const chaptersPending = computed(() => splitsChapters.value && chaptersLoading.value &&
  (props.externalUrl !== '' || timeRange.value.start !== null || timeRange.value.end !== null))
const chapterDownloads = computed(() => {
  if (!options.splitChapters || subtitlesOnly.value || chapters.value.length === 0) return null
  const selected = chapters.value.filter(chapter => selectedChapterNumbers.value.includes(chapter.number))
  const wholeMedia = timeRange.value.start === null && timeRange.value.end === null
  return wholeMedia && !chaptersFromFeed.value && selected.length === chapters.value.length ? null : selected
})

// Picked for this download only, as a video's tracks rarely match another's
const audioLanguages = ref([])
const audioTracks = computed(() => canLookUp.value
  ? listDownloadAudioTracks(props.mediaInfo ?? lookup.value?.info)
  : [])
// Shown from the start while the lookup runs, which can take a while, instead of appearing
// when it finishes, and kept when the video has one track or the lookup fails
const audioTracksShown = computed(() => canLookUp.value && (props.mediaInfo !== null || lookupId.value !== ''))
const audioTrackValues = computed(() => audioTracks.value.map(track => track.language))
const audioTrackNames = computed(() => audioTracks.value.map(({ language, kind }) => {
  const name = languageName(language.replace(/-desc$/i, '')) ?? language
  if (kind === 'original') return t('Downloads.Audio Track.Original', { language: name })
  if (kind === 'dubbed') return t('Downloads.Audio Track.Dubbed', { language: name })
  if (kind === 'descriptive') return t('Downloads.Audio Track.Descriptive', { language: name })
  return name
}))
// The tracks the download gets, which are yt-dlp's choice until others are picked
const selectedAudioLanguages = computed(() => {
  const available = audioLanguages.value.filter(language => audioTrackValues.value.includes(language))
  if (available.length === 0) return audioTrackValues.value.slice(0, 1)
  return options.mode === 'video' ? available : available.slice(0, 1)
})
// The tracks once picked. Until then yt-dlp picks the default track itself, unless a codec
// preference could make it rank another language first, and iOS keeps its compatible formats.
const requestedAudioLanguages = computed(() => !subtitlesOnly.value && audioTracks.value.length > 1 &&
  (audioLanguages.value.length > 0 || (options.mode === 'video' && !!options.videoCodec))
  ? selectedAudioLanguages.value
  : [])
function setAudioLanguages(value) {
  const languages = Array.isArray(value) ? value : [value]
  // The download can't merge more, so the picker keeps the previous tracks
  if (languages.length > MAX_AUDIO_LANGUAGES) return
  // Players name the tracks by their language, which the metadata step writes
  if (languages.length > 1 && selectedAudioLanguages.value.length < 2 && !options.embedMetadata) {
    setOption('embedMetadata', true)
  }
  audioLanguages.value = languages
}

const sizes = computed(() => {
  const info = playbackInfo.value
  if (!info?.formats) return {}
  const values = options.mode === 'video' ? qualities : codecValues.value
  return Object.fromEntries(values.map(value => [value, estimateDownloadSize(info, streamOptions.value, value)]))
})

const languageNames = computed(() => new Intl.DisplayNames([locale.value, 'en'], { type: 'language' }))
function languageName(language) {
  try {
    const name = languageNames.value.of(language)
    // Unknown tags come back as they are
    if (name && name.toLowerCase() !== language.toLowerCase()) return name
  } catch {
    // Not a valid language tag
  }
  return null
}
// The video's own subtitle languages, which replace the selector text field once they load
const subtitleLanguageOptions = computed(() => {
  if (props.isPlaylist) return null
  if (lookupPending.value) return []
  const languages = (props.mediaInfo ?? lookup.value?.info)?.subtitleLanguages
  if (!Array.isArray(languages)) return null
  const entries = languages.map((track) => {
    const name = (track.language && languageName(track.language)) || track.name || track.code
    return {
      code: track.code,
      aliases: track.aliases ?? [],
      translation: track.translation,
      label: track.automatic && !track.translation
        ? t('Video.Player.Auto-generated Caption Template', { language: name })
        : name
    }
  })
  const tracks = entries.filter(entry => !entry.translation)
  const translations = entries.filter(entry => entry.translation)
    .sort((a, b) => a.label.localeCompare(b.label, locale.value))
  return [...tracks, ...translations]
})
const selectedSubtitleLanguages = computed(() => subtitleLanguageOptions.value === null
  ? []
  : matchSubtitleTracks(options.subtitleLanguages, subtitleLanguageOptions.value))
const subtitleLanguagesEmptyLabel = computed(() => {
  // What the download selects until the languages load
  if (lookupPending.value) return options.subtitleLanguages || t('Downloads.Automatic')
  if (subtitleLanguageOptions.value?.length === 0) return t('Downloads.No Subtitles Available')
  // Without --sub-langs, yt-dlp picks a track itself, preferably an English one
  return options.subtitleLanguages.trim() === '' ? t('Downloads.Automatic') : t('Global.None')
})

// A started download keeps its own folder, whatever the options are by now
const ownFolder = computed(() => activeDownload.value?.retryPayload ? activeDownload.value.retryPayload.folder : options.folder)
const downloadFolderPath = computed(() => ownFolder.value || store.getters.getYtDlpDownloadFolderPath)
const downloadFolderRequired = computed(() => DOWNLOADS_NEED_FOLDER && downloadFolderPath.value === '')
const downloadFolderDisplay = computed(() => {
  if (downloadFolderPath.value !== '') return displayAndroidPath(downloadFolderPath.value)
  if (downloadFolderRequired.value) return t('Downloads.Folder Required')
  return process.env.IS_IOS ? t('Downloads.App Folder') : t('Downloads.System Downloads Folder')
})

async function chooseDownloadFolder() {
  try {
    // Android has no default folder until the user picks one
    if (downloadFolderRequired.value) {
      await folders.choose('ytDlpDownloadFolderPath')
      return
    }
    // Only for this download, or the template that it is saved as
    const folder = await folders.chooseForTemplate()
    if (folder !== null) setOption('folder', folder)
  } catch (error) {
    showToast({
      message: error?.message || t('Settings.Data Settings.Unable to write file'),
      icon: ['fas', 'circle-exclamation']
    })
  }
}
const starting = ref(false)
async function startDownload() {
  if (starting.value || !videoSelectionValid.value || optionsInvalid.value) return
  starting.value = true
  try {
    await requestDownload()
  } finally {
    starting.value = false
  }
}
async function requestDownload() {
  const selection = partialVideoSelection.value ? selectedVideos.value : null
  // What the prompt shows on the click, which can change while the feed is read
  const request = {
    ...normalizeOptions(options),
    ...(requestedAudioLanguages.value.length > 0 ? { audioLanguages: requestedAudioLanguages.value } : {}),
    videoId: props.videoId,
    ...(props.externalUrl ? { externalUrl: props.externalUrl, ...getTwitchChatDownloadFields() } : {}),
    // A selection keeps the playlist ID, which plays the downloaded videos in the playlist
    videoIds: selection ? selection.map(video => video.videoId) : [...props.videoIds],
    ...(selection ? { playlistIndexes: selection.map(video => video.position) } : {}),
    playlistId: props.playlistId,
    playlistKey: props.playlistKey,
    isPlaylist: props.isPlaylist,
    ...(props.isPlaylist && props.videoCount > 0 && !selection ? { videoCount: props.videoCount } : {}),
    title: props.title,
    thumbnail: props.thumbnail,
    // edited options no longer describe the template they started from
    template: isDirty.value ? '' : selectedTemplate.value
  }
  const requests = chapterDownloads.value?.map(({ number, title, start, end }) => ({
    ...request,
    startTime: formatDownloadTimestamp(start),
    endTime: end === Infinity ? '' : formatDownloadTimestamp(end),
    chapter: { number, title },
    title: `${props.title} - ${title}`
  })) ?? [request]
  const episodeFields = request.externalUrl ? await getRssEpisodeDownloadFields(request.externalUrl) : {}
  const start = fields => ytDlp.ytDlpDownload({ ...fields, ...episodeFields })
  const started = result => result != null && 'id' in result
  const pending = []
  for (const chapterRequest of requests) {
    const result = start(chapterRequest)
    pending.push(result)
    // Desktop only accepts downloads for a few seconds after a click, so they go out at once.
    // The first one can ask for a permission on Android, which would also queue them out of order.
    if (!process.env.IS_ELECTRON && !started(await result)) break
  }
  const results = await Promise.all(pending)
  if (results.every(started)) {
    if (requests.length === 1) {
      downloadId.value = results[0].id
      return
    }
    // The prompt shows the progress of a single download
    showToast({
      message: downloadStartedMessage(results.find(result => result.waitingFor !== 'unmetered') ?? results[0], props.title, t),
      icon: ['fas', 'download'],
      buttons: [openDownloadsButton(t)]
    })
    close()
    return
  }
  if (requests.length > 1) {
    // Another try leaves out the chapters that started
    deselectedChapterNumbers.value = new Set([
      ...deselectedChapterNumbers.value,
      ...requests.filter((_, index) => started(results[index])).map(({ chapter }) => chapter.number)
    ])
  }
  const failed = results.find(result => result != null && 'error' in result)
  if (failed) {
    showToast({ message: downloadStartFailedMessage(failed, options.customArgs, store.getters.getYtDlpDownloadCustomArgs, t), icon: ['fas', 'circle-exclamation'] })
  }
}
const activeDownload = computed(() => downloadId.value === null
  ? null
  : store.getters.getYtDlpDownloads[downloadId.value] ?? {
    id: downloadId.value, status: 'preparing', percent: 0, speed: null, eta: null, errorMessage: null
  })
const downloadInProgress = computed(() => activeDownload.value !== null &&
  ['queued', 'preparing', 'downloading', 'processing', 'pausing', 'paused'].includes(activeDownload.value.status))
const statusLine = computed(() => {
  const download = activeDownload.value
  if (!download) return ''
  const activity = downloadActivityText(download, t)
  if (download.status === 'queued') return activity || t('Downloads.Queued')
  if (download.status === 'paused') return t('Downloads.Paused')
  if (download.status === 'pausing') return t('Downloads.Pausing')
  if (download.status === 'downloading' && download.live) return recordingStatusText(download, t)
  if (download.status === 'downloading') return activity || t('Downloads.Downloading')
  if (download.status === 'preparing' || download.status === 'processing') return activity
  if (download.status === 'completed') return t('Downloads.Download Complete')
  if (download.status === 'cancelled') return t('Downloads.Download Cancelled')
  return download.errorMessage === 'ENOENT' ? t('Downloads.yt-dlp Not Found') : t('Downloads.Download Failed')
})
const activityStart = computed(() => activeDownload.value ? downloadActivityStart(activeDownload.value) : null)
const outputLine = computed(() => activeDownload.value ? downloadOutputLine(activeDownload.value) : '')
const transferText = computed(() => activeDownload.value ? downloadTransferText(activeDownload.value, t, locale.value) : '')
const detailLineShown = computed(() => activeDownload.value !== null && hasDownloadDetailLine(activeDownload.value))
const progressText = computed(() => [statusLine.value, transferText.value].filter(Boolean).join(' • '))
function cancelDownload() {
  if (downloadId.value !== null) ytDlp.ytDlpCancelDownload(downloadId.value)
}
function stopRecording() {
  if (downloadId.value !== null) ytDlp.ytDlpControlDownload(downloadId.value, 'stop')
}
function openDownloads() {
  close()
  store.dispatch('showSettingsWindow', 'downloads')
}
function close() { emit('close') }
</script>

<style scoped src="./WatchVideoDownloadPrompt.css" />
