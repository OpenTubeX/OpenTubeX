<template>
  <FtSettingsSection
    :title="t('Settings.Categories.Content appearance')"
    :icon="['fas', 'photo-film']"
  >
    <div class="settingsRows">
      <FtSettingsRow
        :title="t('Settings.General Settings.Video View Type.Video View Type')"
        :icon="VIEW_TYPE_ICONS[listType]"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.General Settings.Video View Type.Video View Type')"
          :value="listType"
          setting-key="listType"
          :select-names="viewTypeNames"
          :select-values="VIEW_TYPE_VALUES"
          :option-icons="VIEW_TYPE_OPTION_ICONS"
          @change="listType = $event"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="listType === 'grid'"
        :title="t('Settings.General Settings.Grid Columns.Grid Columns')"
        :icon="['fas', 'table-columns']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.General Settings.Grid Columns.Grid Columns')"
          :value="gridColumns"
          setting-key="gridColumns"
          :select-names="gridColumnNames"
          :select-values="GRID_COLUMN_VALUES"
          @change="gridColumns = $event"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.Theme Settings.Thumbnail Size')"
        :tooltip="t('Tooltips.Theme Settings.Thumbnail Size')"
        :icon="['fas', 'expand']"
      >
        <FtSlider
          hide-label
          :label="t('Settings.Theme Settings.Thumbnail Size')"
          :default-value="thumbnailSize"
          setting-key="thumbnailSize"
          :min-value="MIN_THUMBNAIL_SIZE"
          :max-value="maxThumbnailSize"
          :step="THUMBNAIL_SIZE_STEP"
          value-extension="%"
          @input="previewThumbnailSize"
          @change="store.dispatch('updateThumbnailSize', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.General Settings.Playlist View Type.Playlist View Type')"
        :icon="VIEW_TYPE_ICONS[playlistViewType]"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.General Settings.Playlist View Type.Playlist View Type')"
          :value="playlistViewType"
          setting-key="playlistViewType"
          :select-names="viewTypeNames"
          :select-values="VIEW_TYPE_VALUES"
          :option-icons="VIEW_TYPE_OPTION_ICONS"
          @change="playlistViewType = $event"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="playlistViewType === 'grid'"
        :title="t('Settings.General Settings.Grid Columns.Playlist Grid Columns')"
        :icon="['fas', 'table-columns']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.General Settings.Grid Columns.Playlist Grid Columns')"
          :value="playlistGridColumns"
          setting-key="playlistGridColumns"
          :select-names="gridColumnNames"
          :select-values="GRID_COLUMN_VALUES"
          @change="playlistGridColumns = $event"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.Theme Settings.Playlist Thumbnail Size')"
        :tooltip="t('Tooltips.Theme Settings.Playlist Thumbnail Size')"
        :icon="['fas', 'expand']"
      >
        <FtSlider
          hide-label
          :label="t('Settings.Theme Settings.Playlist Thumbnail Size')"
          :default-value="playlistThumbnailSize"
          setting-key="playlistThumbnailSize"
          :min-value="MIN_THUMBNAIL_SIZE"
          :max-value="maxPlaylistThumbnailSize"
          :step="THUMBNAIL_SIZE_STEP"
          value-extension="%"
          @input="previewPlaylistThumbnailSize"
          @change="store.dispatch('updatePlaylistThumbnailSize', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.General Settings.Title Lines.Title Lines')"
        :tooltip="t('Tooltips.General Settings.Title Lines')"
        :icon="['fas', 'align-left']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.General Settings.Title Lines.Title Lines')"
          :value="titleLineLimit"
          setting-key="titleLineLimit"
          :select-names="titleLineLimitNames"
          :select-values="TITLE_LINE_LIMIT_VALUES"
          @change="store.dispatch('updateTitleLineLimit', $event)"
        />
      </FtSettingsRow>
      <FtSettingSwitchRow
        setting="showDistractionFreeTitles"
        :title="t('Settings.Distraction Free Settings.Display Titles Without Excessive Capitalisation')"
        :icon="['fas', 'font']"
      />
      <FtSettingSwitchRow
        setting="shortenViewCounts"
        :description="t('Tooltips.Distraction Free Settings.Shorten View Counts')"
        :title="t('Settings.Distraction Free Settings.Shorten View Counts')"
        :icon="['fas', 'hashtag']"
      />
      <FtSettingSwitchRow
        setting="showWatchDates"
        :description="t('Tooltips.Distraction Free Settings.Show Watch Dates')"
        :title="t('Settings.Distraction Free Settings.Show Watch Dates')"
        :icon="['fas', 'clock-rotate-left']"
      />
      <FtSettingSwitchRow
        setting="showVideoMenuButton"
        :title="t('Settings.General Settings.Show Video Menu Button')"
        :icon="['fas', 'ellipsis-vertical']"
      />
      <FtSettingSwitchRow
        setting="showQueueMenuButtons"
        :title="t('Settings.General Settings.Show Queue Menu Buttons')"
        :icon="['fas', 'queue']"
      />
      <FtSettingSwitchRow
        setting="showWatchPlaylistMenuButtons"
        :title="t('Settings.General Settings.Show Watch Playlist Menu Buttons')"
        :icon="['fas', 'list-ol']"
      />
      <FtSettingsRow
        v-if="!IS_CAPACITOR && !phoneLayout"
        :title="t('Settings.General Settings.Extra Thumbnail Action Button.Extra Thumbnail Action Button')"
        :icon="['fas', 'ellipsis-vertical']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.General Settings.Extra Thumbnail Action Button.Extra Thumbnail Action Button')"
          :value="effectiveExtraThumbnailAction"
          setting-key="extraThumbnailAction"
          :select-names="extraThumbnailActionNames"
          :select-values="extraThumbnailActionValues"
          :option-icons="extraThumbnailActionIcons"
          @change="extraThumbnailAction = $event"
        />
      </FtSettingsRow>
      <!-- Swipes work wherever there is a touch screen, not only on phones. -->
      <template v-if="IS_CAPACITOR || phoneLayout || HAS_TOUCH_SCREEN">
        <FtSettingsRow
          v-for="side in thumbnailSwipeSides"
          :key="side.settingKey"
          :description="t('Settings.General Settings.Thumbnail Swipe Gestures.Description')"
          :title="side.label"
          :icon="getThumbnailSwipeIcon(store.getters[side.getter])"
        >
          <FtSelect
            hide-label
            :placeholder="side.label"
            :value="getThumbnailSwipeValue(store.getters[side.getter])"
            :setting-key="side.settingKey"
            :select-names="thumbnailSwipeActionNames"
            :select-values="thumbnailSwipeActionValues"
            :option-icons="thumbnailSwipeActionIcons"
            @change="store.dispatch(side.updater, $event)"
          />
        </FtSettingsRow>
      </template>
      <FtSettingsRow
        :title="t('Settings.General Settings.Thumbnail Preference.Thumbnail Preference')"
        :description="t('Tooltips.General Settings.Thumbnail Preference')"
        :icon="['fas', 'images']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.General Settings.Thumbnail Preference.Thumbnail Preference')"
          :value="thumbnailPreference"
          setting-key="thumbnailPreference"
          :sync-setting-keys="['thumbnailPreference', 'blurThumbnails']"
          :is-changed="thumbnailPreferenceChanged"
          :select-names="thumbnailTypeNames"
          :select-values="THUMBNAIL_TYPE_VALUES"
          @change="handleThumbnailPreferenceChange"
          @reset="resetThumbnailPreference"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.General Settings.Thumbnail Previews')"
        :description="t('Tooltips.General Settings.Thumbnail Previews')"
        performance-impact-key="thumbnailPreviewMode"
        :icon="['fas', 'film']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.General Settings.Thumbnail Previews')"
          :value="store.getters.getThumbnailPreviewMode"
          setting-key="thumbnailPreviewMode"
          :select-names="thumbnailPreviewModeNames"
          :select-values="THUMBNAIL_PREVIEW_MODE_VALUES"
          @change="store.dispatch('updateThumbnailPreviewMode', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.General Settings.Data Saver Thumbnails')"
        :description="t('Tooltips.General Settings.Data Saver Thumbnails')"
        :icon="['fas', 'signal']"
      >
        <FtSelect
          v-if="SUPPORTS_METERED_NETWORK_DETECTION"
          hide-label
          :placeholder="t('Settings.General Settings.Data Saver Thumbnails')"
          :value="thumbnailDataSaverMode"
          setting-key="thumbnailDataSaverMode"
          :select-names="thumbnailDataSaverModeNames"
          :select-values="THUMBNAIL_DATA_SAVER_MODE_VALUES"
          @change="store.dispatch('updateThumbnailDataSaverMode', $event)"
        />
        <FtToggleSwitch
          v-else
          :label="t('Settings.General Settings.Data Saver Thumbnails')"
          hide-label
          :default-value="thumbnailDataSaverMode === 'always'"
          setting-key="thumbnailDataSaverMode"
          @change="store.dispatch('updateThumbnailDataSaverMode', $event ? 'always' : 'off')"
        />
      </FtSettingsRow>
    </div>
    <PageViewTypeSettings />
  </FtSettingsSection>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingSwitchRow from '../../FtSettingSwitchRow/FtSettingSwitchRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtSlider from '../../FtSlider/FtSlider.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import PageViewTypeSettings from './PageViewTypeSettings.vue'

import { THUMBNAIL_PREVIEW_LABELS } from '../../../helpers/thumbnailPreview'
import store from '../../../store/index'
import { useSetting } from '../../../composables/useSetting'
import { DEFAULT_SETTINGS } from '../../../store/modules/settings'
import { useThumbnailSizeSlider } from '../../../composables/useThumbnailSizeSlider'
import { useViewTypeNames, VIEW_TYPE_ICONS, VIEW_TYPE_OPTION_ICONS } from '../../../composables/useListType'
import { VIEW_TYPE_VALUES } from '../../../../pageListTypes'
import { MIN_THUMBNAIL_SIZE, THUMBNAIL_SIZE_STEP } from '../../../constants/thumbnailSize'
import { usePhoneLayout } from '../../../composables/usePhoneLayout'
import { hasTouchScreen } from '../../../helpers/touchScreen'
import { supportsYtDlp } from '../../../helpers/ytDlpCapabilities'

const { t } = useI18n()

const USING_ELECTRON = !!process.env.IS_ELECTRON
const IS_CAPACITOR = !!process.env.IS_CAPACITOR
const HAS_TOUCH_SCREEN = hasTouchScreen()
const phoneLayout = usePhoneLayout()

const { viewTypeNames } = useViewTypeNames()

const listType = useSetting('listType')

const playlistViewType = useSetting('playlistViewType')

// 0 lets the window width and thumbnail size decide; one column is Full Width.
const GRID_COLUMN_VALUES = [0, 2, 3, 4, 5, 6, 7, 8, 9, 10]

const gridColumnNames = computed(() => GRID_COLUMN_VALUES.map(columns => (
  columns === 0 ? t('Settings.General Settings.Grid Columns.Auto') : String(columns)
)))

const gridColumns = useSetting('gridColumns')

const playlistGridColumns = useSetting('playlistGridColumns')

const { thumbnailSize, maxThumbnailSize } = useThumbnailSizeSlider()
const { thumbnailSize: playlistThumbnailSize, maxThumbnailSize: maxPlaylistThumbnailSize } = useThumbnailSizeSlider('playlistThumbnailSize')

/**
 * @param {number} value
 */
function previewThumbnailSize(value) {
  store.dispatch('previewSetting', { settingId: 'thumbnailSize', value })
}

function previewPlaylistThumbnailSize(value) {
  store.dispatch('previewSetting', { settingId: 'playlistThumbnailSize', value })
}

const THUMBNAIL_PREVIEW_MODE_VALUES = Object.keys(THUMBNAIL_PREVIEW_LABELS)
// eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys -- Static keys shared with Quick Settings and sync.
const thumbnailPreviewModeNames = computed(() => Object.values(THUMBNAIL_PREVIEW_LABELS).map(key => t(key)))

// Only Android reports metered networks, elsewhere the switch toggles Always.
const SUPPORTS_METERED_NETWORK_DETECTION = process.env.IS_ANDROID

const THUMBNAIL_DATA_SAVER_MODE_VALUES = ['off', 'metered', 'always']
const thumbnailDataSaverModeNames = computed(() => [
  t('Settings.General Settings.Data Saver Thumbnail Modes.Off'),
  t('Settings.General Settings.Data Saver Thumbnail Modes.On Metered Networks'),
  t('Settings.General Settings.Data Saver Thumbnail Modes.Always'),
])

/** @type {import('vue').ComputedRef<'off' | 'metered' | 'always'>} */
const thumbnailDataSaverMode = computed(() => store.getters.getThumbnailDataSaverMode)

// 0 shows titles in full.
const TITLE_LINE_LIMIT_VALUES = [1, 2, 3, 0]

const titleLineLimitNames = computed(() => TITLE_LINE_LIMIT_VALUES.map(lines => (
  lines === 0 ? t('Settings.General Settings.Title Lines.Unlimited') : String(lines)
)))

/** @type {import('vue').ComputedRef<number>} */
const titleLineLimit = computed(() => store.getters.getTitleLineLimit)

const THUMBNAIL_TYPE_VALUES = ['', 'start', 'middle', 'end', 'hidden', 'blur']

const thumbnailTypeNames = computed(() => [
  t('Settings.General Settings.Thumbnail Preference.Default'),
  t('Settings.General Settings.Thumbnail Preference.Beginning'),
  t('Settings.General Settings.Thumbnail Preference.Middle'),
  t('Settings.General Settings.Thumbnail Preference.End'),
  t('Settings.General Settings.Thumbnail Preference.Hidden'),
  t('Settings.General Settings.Thumbnail Preference.Blur')
])

/** @type {import('vue').ComputedRef<boolean>} */
const blurThumbnails = computed(() => store.getters.getBlurThumbnails)

/** @type {import('vue').ComputedRef<'' | 'start' | 'middle' | 'end' | 'hidden' | 'blur'>} */
const thumbnailPreference = computed(() => {
  if (blurThumbnails.value) return 'blur'
  // Quick settings can turn blurring off independently of the thumbnail style.
  const preference = store.getters.getThumbnailPreference
  return preference === 'blur' ? '' : preference
})

const thumbnailPreferenceChanged = computed(() => (
  blurThumbnails.value !== DEFAULT_SETTINGS.blurThumbnails ||
  store.getters.getThumbnailPreference !== DEFAULT_SETTINGS.thumbnailPreference
))

/**
 * @param {'' | 'start' | 'middle' | 'end' | 'hidden' | 'blur'} value
 */
function handleThumbnailPreferenceChange(value) {
  store.dispatch('updateBlurThumbnails', value === 'blur')
  store.dispatch('updateThumbnailPreference', value)
}

function resetThumbnailPreference() {
  store.dispatch('updateBlurThumbnails', DEFAULT_SETTINGS.blurThumbnails)
  store.dispatch('updateThumbnailPreference', DEFAULT_SETTINGS.thumbnailPreference)
}

const enableDownloads = computed(() => store.getters.getEnableDownloads)

const extraThumbnailAction = useSetting('extraThumbnailAction')

const effectiveExtraThumbnailAction = computed(() => (
  extraThumbnailActionValues.value.includes(extraThumbnailAction.value)
    ? extraThumbnailAction.value
    : ''
))

const extraThumbnailActions = computed(() => [
  ['', t('Settings.General Settings.Extra Thumbnail Action Button.None'), ['fas', 'xmark']],
  ['history', t('Settings.General Settings.Extra Thumbnail Action Button.Mark as Watched'), ['fas', 'eye']],
  ['markAsFullySeen', t('Video.Mark As Fully Watched'), ['fas', 'flag-checkered']],
  ['markAsSeen', t('Subscriptions.Mark As Seen'), ['fas', 'check']],
  ['playNext', t('Video.Play Next'), ['fas', 'play-next']],
  ['addToQueue', t('Video.Add to Queue'), ['fas', 'add-to-queue']],
  ...(USING_ELECTRON && store.getters.getTabsEnabled ? [['openBackgroundTab', t('Context Menu.Open in a Background Tab'), ['fas', 'clone']]] : []),
  ['copyYoutube', t('Settings.General Settings.Extra Thumbnail Action Button.Copy YouTube Link'), ['fas', 'link']],
  ['openYoutube', t('Settings.General Settings.Extra Thumbnail Action Button.Open in YouTube'), ['fab', 'youtube']],
  ...(supportsYtDlp && enableDownloads.value ? [['download', t('Downloads.Download'), ['fas', 'download']]] : []),
])

const extraThumbnailActionValues = computed(() => extraThumbnailActions.value.map(([value]) => value))
const extraThumbnailActionNames = computed(() => extraThumbnailActions.value.map(([, name]) => name))
const extraThumbnailActionIcons = computed(() => extraThumbnailActions.value.map(([, , icon]) => icon))

const thumbnailSwipeSides = computed(() => [{
  label: t('Settings.General Settings.Thumbnail Swipe Gestures.Left'),
  settingKey: 'thumbnailLeftSwipeAction',
  getter: 'getThumbnailLeftSwipeAction',
  updater: 'updateThumbnailLeftSwipeAction'
}, {
  label: t('Settings.General Settings.Thumbnail Swipe Gestures.Right'),
  settingKey: 'thumbnailRightSwipeAction',
  getter: 'getThumbnailRightSwipeAction',
  updater: 'updateThumbnailRightSwipeAction'
}])

const thumbnailSwipeActions = computed(() => [
  ['disabled', t('Settings.Player Settings.Swipe Gestures.Disabled')],
  ['addToPlaylist', t('User Playlists.Add to Playlist')],
  ['history', t('Video.Mark As Watched')],
  ['markAsFullySeen', t('Video.Mark As Fully Watched')],
  ['quickBookmark', t('Tab Organizer.Icon Labels.Bookmark')],
  ['addToQueue', t('Video.Add to Queue')],
  ['playNext', t('Video.Play Next')],
  ['copyYoutube', t('Video.Copy YouTube Link')],
  ...(IS_CAPACITOR ? [['share', t('Share.Share Link')]] : []),
  ...(supportsYtDlp && enableDownloads.value ? [['download', t('Downloads.Download')]] : []),
])
function getThumbnailSwipeIcon(action) {
  return {
    addToPlaylist: ['fac', 'playlist-add'],
    history: ['fas', 'eye'],
    markAsFullySeen: ['fas', 'flag-checkered'],
    quickBookmark: ['far', 'bookmark'],
    addToQueue: ['fas', 'add-to-queue'],
    playNext: ['fas', 'play-next'],
    copyYoutube: ['fas', 'link'],
    share: ['fas', 'share-nodes'],
    download: ['fas', 'download'],
  }[getThumbnailSwipeValue(action)] ?? ['fas', 'xmark']
}

const thumbnailSwipeActionValues = computed(() => thumbnailSwipeActions.value.map(([value]) => value))
const thumbnailSwipeActionNames = computed(() => thumbnailSwipeActions.value.map(([, name]) => name))
const thumbnailSwipeActionIcons = computed(() => thumbnailSwipeActionValues.value.map(getThumbnailSwipeIcon))

function getThumbnailSwipeValue(action) {
  return thumbnailSwipeActionValues.value.includes(action) ? action : 'disabled'
}
</script>
