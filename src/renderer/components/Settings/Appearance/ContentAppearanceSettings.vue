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
          @change="updateListType"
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
          @change="updateGridColumns"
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
          @change="updateThumbnailSize"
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
          @change="updatePlaylistViewType"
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
          @change="updatePlaylistGridColumns"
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
          @change="updatePlaylistThumbnailSize"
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
      <FtSettingsRow
        :title="t('Settings.Distraction Free Settings.Display Titles Without Excessive Capitalisation')"
        :icon="['fas', 'font']"
      >
        <FtToggleSwitch
          :label="t('Settings.Distraction Free Settings.Display Titles Without Excessive Capitalisation')"
          hide-label
          :default-value="store.getters.getShowDistractionFreeTitles"
          setting-key="showDistractionFreeTitles"
          @change="store.dispatch('updateShowDistractionFreeTitles', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :description="t('Tooltips.Distraction Free Settings.Shorten View Counts')"
        :title="t('Settings.Distraction Free Settings.Shorten View Counts')"
        :icon="['fas', 'hashtag']"
      >
        <FtToggleSwitch
          :label="t('Settings.Distraction Free Settings.Shorten View Counts')"
          hide-label
          :default-value="store.getters.getShortenViewCounts"
          setting-key="shortenViewCounts"
          @change="store.dispatch('updateShortenViewCounts', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :description="t('Tooltips.Distraction Free Settings.Show Watch Dates')"
        :title="t('Settings.Distraction Free Settings.Show Watch Dates')"
        :icon="['fas', 'clock-rotate-left']"
      >
        <FtToggleSwitch
          :label="t('Settings.Distraction Free Settings.Show Watch Dates')"
          hide-label
          :default-value="store.getters.getShowWatchDates"
          setting-key="showWatchDates"
          @change="store.dispatch('updateShowWatchDates', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.General Settings.Show Video Menu Button')"
        :icon="['fas', 'ellipsis-vertical']"
      >
        <FtToggleSwitch
          :label="t('Settings.General Settings.Show Video Menu Button')"
          hide-label
          :default-value="showVideoMenuButton"
          setting-key="showVideoMenuButton"
          @change="store.dispatch('updateShowVideoMenuButton', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.General Settings.Show Queue Menu Buttons')"
        :icon="['fas', 'queue']"
      >
        <FtToggleSwitch
          :label="t('Settings.General Settings.Show Queue Menu Buttons')"
          hide-label
          :default-value="showQueueMenuButtons"
          setting-key="showQueueMenuButtons"
          @change="store.dispatch('updateShowQueueMenuButtons', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.General Settings.Show Watch Playlist Menu Buttons')"
        :icon="['fas', 'list-ol']"
      >
        <FtToggleSwitch
          :label="t('Settings.General Settings.Show Watch Playlist Menu Buttons')"
          hide-label
          :default-value="showWatchPlaylistMenuButtons"
          setting-key="showWatchPlaylistMenuButtons"
          @change="store.dispatch('updateShowWatchPlaylistMenuButtons', $event)"
        />
      </FtSettingsRow>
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
        :title="t('Settings.General Settings.Show Thumbnail Previews')"
        :description="t('Tooltips.General Settings.Show Thumbnail Previews')"
        :icon="['fas', 'film']"
      >
        <FtToggleSwitch
          :label="t('Settings.General Settings.Show Thumbnail Previews')"
          hide-label
          :default-value="showThumbnailPreviews"
          setting-key="showThumbnailPreviews"
          @change="updateShowThumbnailPreviews"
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
  <FtSettingsSection
    :title="t('Settings.Theme Settings.Sections.Player')"
    :icon="['fas', 'play']"
  >
    <div class="settingsRows">
      <FtSettingsRow
        :title="$t('Settings.Theme Settings.Use Grid Player Menu')"
        :description="$t('Tooltips.Theme Settings.Use Grid Player Menu')"
        :icon="['fas', 'border-all']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Theme Settings.Use Grid Player Menu')"
          hide-label
          :default-value="usePlayerMenuGrid"
          setting-key="usePlayerMenuGrid"
          @change="updateUsePlayerMenuGrid"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="$t('Settings.Theme Settings.Frosted Glass Player UI')"
        :icon="['fas', 'opacity']"
      >
        <FtToggleSwitch
          :label="$t('Settings.Theme Settings.Frosted Glass Player UI')"
          hide-label
          :default-value="useFrostedGlassPlayerUi"
          setting-key="useFrostedGlassPlayerUi"
          @change="store.dispatch('updateUseFrostedGlassPlayerUi', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="IS_CAPACITOR"
        :title="t('Settings.Theme Settings.Compact Mobile Mini Player')"
        :icon="['fas', 'picture-in-picture']"
      >
        <FtToggleSwitch
          :label="t('Settings.Theme Settings.Compact Mobile Mini Player')"
          hide-label
          :default-value="compactMobileMiniPlayer"
          setting-key="compactMobileMiniPlayer"
          @change="store.dispatch('updateCompactMobileMiniPlayer', $event)"
        />
      </FtSettingsRow>
    </div>
    <FtRelatedSettings topic="playerAppearance" />
  </FtSettingsSection>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtRelatedSettings from '../../FtRelatedSettings/FtRelatedSettings.vue'
import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtSlider from '../../FtSlider/FtSlider.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import PageViewTypeSettings from './PageViewTypeSettings.vue'

import store from '../../../store/index'
import { DEFAULT_SETTINGS } from '../../../store/modules/settings'
import { useThumbnailSizeSlider } from '../../../composables/useThumbnailSizeSlider'
import { useViewTypeNames, VIEW_TYPE_ICONS, VIEW_TYPE_OPTION_ICONS } from '../../../composables/useListType'
import { VIEW_TYPE_VALUES } from '../../../../pageListTypes'
import { MIN_THUMBNAIL_SIZE, THUMBNAIL_SIZE_STEP } from '../../../constants/thumbnailSize'

const { t } = useI18n()

const { viewTypeNames } = useViewTypeNames()

/** @type {import('vue').ComputedRef<'grid' | 'fullWidth' | 'list'>} */
const listType = computed(() => store.getters.getListType)

/**
 * @param {'grid' | 'list'} value
 */
function updateListType(value) {
  store.dispatch('updateListType', value)
}

/** @type {import('vue').ComputedRef<'grid' | 'list'>} */
const playlistViewType = computed(() => store.getters.getPlaylistViewType)

/**
 * @param {'grid' | 'list'} value
 */
function updatePlaylistViewType(value) {
  store.dispatch('updatePlaylistViewType', value)
}

// 0 lets the window width and thumbnail size decide; one column is Full Width.
const GRID_COLUMN_VALUES = [0, 2, 3, 4, 5, 6, 7, 8, 9, 10]

const gridColumnNames = computed(() => GRID_COLUMN_VALUES.map(columns => (
  columns === 0 ? t('Settings.General Settings.Grid Columns.Auto') : String(columns)
)))

/** @type {import('vue').ComputedRef<number>} */
const gridColumns = computed(() => store.getters.getGridColumns)

/**
 * @param {number} value
 */
function updateGridColumns(value) {
  store.dispatch('updateGridColumns', value)
}

/** @type {import('vue').ComputedRef<number>} */
const playlistGridColumns = computed(() => store.getters.getPlaylistGridColumns)

/**
 * @param {number} value
 */
function updatePlaylistGridColumns(value) {
  store.dispatch('updatePlaylistGridColumns', value)
}

const { thumbnailSize, maxThumbnailSize } = useThumbnailSizeSlider()
const { thumbnailSize: playlistThumbnailSize, maxThumbnailSize: maxPlaylistThumbnailSize } = useThumbnailSizeSlider('playlistThumbnailSize')

/**
 * @param {number} value
 */
function previewThumbnailSize(value) {
  store.commit('setThumbnailSize', value)
}

/**
 * @param {number} value
 */
function updateThumbnailSize(value) {
  store.dispatch('updateThumbnailSize', value)
}

function previewPlaylistThumbnailSize(value) {
  store.commit('setPlaylistThumbnailSize', value)
}

function updatePlaylistThumbnailSize(value) {
  store.dispatch('updatePlaylistThumbnailSize', value)
}

/** @type {import('vue').ComputedRef<boolean>} */
const showVideoMenuButton = computed(() => store.getters.getShowVideoMenuButton)
const showQueueMenuButtons = computed(() => store.getters.getShowQueueMenuButtons)
const showWatchPlaylistMenuButtons = computed(() => store.getters.getShowWatchPlaylistMenuButtons)

/** @type {import('vue').ComputedRef<boolean>} */
const showThumbnailPreviews = computed(() => store.getters.getShowThumbnailPreviews)

// Only Android reports metered networks, elsewhere the switch toggles Always.
const SUPPORTS_METERED_NETWORK_DETECTION = process.env.IS_CAPACITOR && !process.env.IS_IOS
const IS_CAPACITOR = !!process.env.IS_CAPACITOR

const usePlayerMenuGrid = computed(() => store.getters.getUsePlayerMenuGrid)
const useFrostedGlassPlayerUi = computed(() => store.getters.getUseFrostedGlassPlayerUi)
const compactMobileMiniPlayer = computed(() => store.getters.getCompactMobileMiniPlayer)

/** @param {boolean} value */
function updateUsePlayerMenuGrid(value) {
  store.dispatch('updateUsePlayerMenuGrid', value)
}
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

/**
 * @param {boolean} value
 */
function updateShowThumbnailPreviews(value) {
  store.dispatch('updateShowThumbnailPreviews', value)
}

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
</script>
