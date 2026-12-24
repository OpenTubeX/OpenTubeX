<template>
  <div
    class="settingsCategory storageSettings"
    :aria-busy="isRefreshing || cleanupInProgress"
  >
    <FtSettingsSection
      v-if="SUPPORTS_STORAGE_USAGE"
      :title="t('Settings.Storage Settings.Storage')"
      hide-title
    >
      <figure
        class="storageBreakdown"
        :aria-label="chartAriaLabel"
      >
        <div class="storageTotal">
          <span>{{ t('Settings.Storage Settings.Shown Total') }}</span>
          <strong>{{ chartTotalText }}</strong>
        </div>
        <div
          class="storageBar"
          :class="{ empty: chartSegments.length === 0 }"
        >
          <span
            v-for="item in chartSegments"
            :key="item.key"
            class="storageBarSegment"
            :class="{ active: item.key === activeChartKey }"
            :data-chart-segment="item.key"
            :style="{ backgroundColor: item.color, flexGrow: item.bytes }"
            role="img"
            tabindex="0"
            :aria-label="item.ariaLabel"
            @mouseenter="hoveredChartKey = item.key"
            @mouseleave="hoveredChartKey = null"
            @focus="focusedChartKey = item.key"
            @blur="focusedChartKey = null"
          />
        </div>
        <figcaption class="storageBreakdownDetails">
          <!-- Keeps the page from jumping once the sizes are known -->
          <ul
            v-if="!hasLoadedUsage"
            aria-hidden="true"
          >
            <li
              v-for="index in MAX_CHART_PARTS + 1"
              :key="index"
            >
              <span class="storageLegendPlaceholder ft-shimmer" />
            </li>
          </ul>
          <ul v-else>
            <li
              v-for="item in chartItems"
              :key="item.key"
              :class="{ active: item.key === activeChartKey }"
              :data-chart-item="item.key"
              @mouseenter="hoveredChartKey = item.key"
              @mouseleave="hoveredChartKey = null"
              @focusin="focusedChartKey = item.key"
              @focusout="focusedChartKey = null"
            >
              <span
                class="storageLegendMarker"
                :style="{ backgroundColor: item.color }"
                aria-hidden="true"
              />
              <span class="storageLegendLabel">
                <span>{{ item.label }}</span>
                <FtTooltip
                  v-if="item.hint"
                  position="top"
                  :tooltip="item.hint"
                  allow-newlines
                />
              </span>
              <span class="storageLegendValue">
                <strong>{{ item.size }}</strong>
                <span class="storageLegendPercentage">{{ item.percentage }}</span>
              </span>
            </li>
          </ul>
        </figcaption>
      </figure>
    </FtSettingsSection>

    <FtSettingsSection
      v-if="USING_ELECTRON"
      :title="t('Settings.Download Settings.Download Settings')"
      :icon="['fas', 'download']"
    >
      <StorageItem
        :icon="['fas', 'download']"
        :title="t('Settings.Storage Settings.Downloaded Media')"
        :size="downloadedMediaText"
        :description="t('Settings.Storage Settings.Downloaded Media Description')"
        :location="downloadFolderLocation"
        location-is-directory
      >
        <FtButton
          :label="t('Downloads.Open Downloads')"
          :icon="['fas', 'download']"
          @click="openDownloads"
        />
      </StorageItem>
      <StorageItem
        :icon="['fas', 'file-arrow-down']"
        :title="t('Settings.Storage Settings.Download History Records')"
        :size="sizeText('downloadRecords')"
        :description="t('Settings.Storage Settings.Download History Records Description', {
          count: finishedDownloads.length
        }, finishedDownloads.length)"
        location="downloads.json"
      >
        <FtButton
          :label="t('Settings.Storage Settings.Clear Download History Records')"
          theme="destructive"
          variant="outlined"
          :icon="['fas', 'trash']"
          :disabled="finishedDownloads.length === 0"
          @click="requestCleanup('download-records')"
        />
      </StorageItem>
    </FtSettingsSection>

    <FtSettingsSection
      v-if="IS_CAPACITOR && supportsYtDlp"
      :title="t('Settings.Download Settings.Download Settings')"
      :icon="['fas', 'download']"
    >
      <StorageItem
        :icon="['fas', 'file-arrow-down']"
        :title="t('Settings.Storage Settings.Unfinished Downloads')"
        :size="sizeText('unfinishedDownloads')"
        :description="t('Settings.Storage Settings.Unfinished Downloads Description')"
      >
        <FtButton
          :label="t('Downloads.Open Downloads')"
          :icon="['fas', 'download']"
          @click="openDownloads"
        />
        <FtButton
          :label="t('Settings.Storage Settings.Delete Partial Files')"
          theme="destructive"
          variant="outlined"
          :icon="['fas', 'trash']"
          :disabled="isUsageEmpty('unfinishedDownloads')"
          @click="requestCleanup('partial-downloads')"
        />
      </StorageItem>
    </FtSettingsSection>

    <FtSettingsSection
      :title="t('Settings.Storage Settings.Replaceable Caches')"
      :icon="['fas', 'box-archive']"
    >
      <StorageItem
        :icon="['fas', 'rss']"
        :title="t('Settings.Storage Settings.Subscription Feed Cache')"
        :size="storedDataSizeText('subscriptionCache')"
        :description="t('Settings.Storage Settings.Subscription Feed Cache Description')"
        :location="storedDataLocation('subscription-cache.sqlite')"
      >
        <FtButton
          :label="t('Settings.Storage Settings.Clear Subscription Feed Cache')"
          theme="destructive"
          variant="outlined"
          :icon="['fas', 'trash']"
          :disabled="isUsageEmpty('subscriptionCache')"
          @click="requestCleanup('subscription-cache')"
        />
      </StorageItem>
      <StorageItem
        :icon="['fas', 'database']"
        :title="t('Settings.Storage Settings.Channel Index')"
        :size="storedDataSizeText('channelIndex')"
        :description="t('Settings.Storage Settings.Channel Index Description', {
          channels: t('Global.Counts.Channel Count', { count: channelIndexChannels }, channelIndexChannels)
        })"
        :location="storedDataLocation('channel-index.sqlite')"
      >
        <FtButton
          :label="t('Settings.Storage Settings.Clear Channel Index')"
          theme="destructive"
          variant="outlined"
          :icon="['fas', 'trash']"
          :disabled="channelIndexEmpty"
          @click="requestCleanup('channel-index')"
        />
      </StorageItem>
      <StorageItem
        :icon="['fas', 'memory']"
        :title="t('Settings.Storage Settings.Session Search Cache')"
        :size="t('Settings.Storage Settings.In Memory')"
        :description="t('Settings.Storage Settings.Session Search Cache Description', {
          count: sessionSearchCount
        }, sessionSearchCount)"
      >
        <FtButton
          :label="t('Settings.Storage Settings.Clear Session Search Cache')"
          theme="destructive"
          variant="outlined"
          :icon="['fas', 'trash']"
          :disabled="sessionSearchCount === 0"
          @click="requestCleanup('session-search')"
        />
      </StorageItem>
      <StorageItem
        v-if="IS_CAPACITOR"
        :icon="['fas', 'globe']"
        :title="t('Settings.Storage Settings.Browser Caches')"
        :size="sizeText('androidCache')"
        :description="t('Settings.Storage Settings.Browser Caches Hint')"
      >
        <FtButton
          :label="t('Settings.Storage Settings.Clear Cache')"
          theme="destructive"
          variant="outlined"
          :icon="['fas', 'trash']"
          :disabled="isUsageEmpty('androidCache')"
          @click="requestCleanup('android-cache')"
        />
      </StorageItem>
      <template v-if="USING_ELECTRON">
        <StorageItem
          :icon="['fas', 'network-wired']"
          :title="t('Settings.Storage Settings.HTTP Cache')"
          :size="sizeText('httpCache')"
          :description="t('Settings.Storage Settings.HTTP Cache Description')"
          :location="t('Settings.Storage Settings.Managed By Electron')"
        >
          <FtButton
            :label="t('Settings.Storage Settings.Clear HTTP Cache')"
            theme="destructive"
            variant="outlined"
            :icon="['fas', 'trash']"
            :disabled="isUsageEmpty('httpCache')"
            @click="requestCleanup('http-cache')"
          />
        </StorageItem>
      </template>
      <StorageItem
        v-if="SUPPORTS_STORAGE_USAGE"
        :icon="['fas', 'images']"
        :title="t('Settings.Storage Settings.Tab Image Cache')"
        :size="sizeText('tabPreviews')"
        :description="t('Settings.Storage Settings.Tab Image Cache Description')"
        :location="storedDataLocation('tab-previews/')"
        location-is-directory
      >
        <FtButton
          :label="t('Settings.Storage Settings.Clear Tab Image Cache')"
          theme="destructive"
          variant="outlined"
          :icon="['fas', 'trash']"
          :disabled="isUsageEmpty('tabPreviews')"
          @click="requestCleanup('tab-previews')"
        />
      </StorageItem>
      <template v-if="USING_ELECTRON">
        <StorageItem
          :icon="['fas', 'circle-play']"
          :title="t('Settings.Storage Settings.Playback Caches')"
          :size="playbackCachesText"
          :description="t('Settings.Storage Settings.Playback Caches Description')"
          location="yt-dlp-playback-cache/, player_cache/"
        >
          <template #setting>
            <FtSlider
              :label="t('Settings.Storage Settings.Playback URL Cache Entry Size')"
              :tooltip="t('Settings.Storage Settings.Playback URL Cache Entry Size Tooltip')"
              :default-value="ytDlpPlaybackCacheMaxEntrySize"
              setting-key="ytDlpPlaybackCacheMaxEntrySize"
              :min-value="MIN_YT_DLP_PLAYBACK_CACHE_MAX_ENTRY_SIZE_MB"
              :max-value="MAX_YT_DLP_PLAYBACK_CACHE_MAX_ENTRY_SIZE_MB"
              :step="1"
              value-extension=" MB"
              @change="store.dispatch('updateYtDlpPlaybackCacheMaxEntrySize', $event)"
            />
          </template>
          <FtButton
            :label="t('Settings.Storage Settings.Clear Playback Caches')"
            theme="destructive"
            variant="outlined"
            :icon="['fas', 'trash']"
            :disabled="isUsageEmpty('ytDlpPlayback', 'playerCache')"
            @click="requestCleanup('playback-caches')"
          />
        </StorageItem>
      </template>
      <StorageItem
        :icon="['fas', 'language']"
        :title="t('Settings.Storage Settings.Language Models')"
        :size="sizeText('languageModels')"
        :description="t('Settings.Storage Settings.Language Models Description')"
      >
        <FtButton
          :label="t('Settings.Storage Settings.Manage Language Models')"
          :icon="['fas', 'language']"
          @click="openLanguageSettings"
        />
        <FtButton
          :label="t('Settings.Storage Settings.Delete Language Models')"
          theme="destructive"
          variant="outlined"
          :icon="['fas', 'trash']"
          :disabled="isUsageEmpty('languageModels')"
          @click="requestCleanup('language-models')"
        />
      </StorageItem>
    </FtSettingsSection>

    <FtSettingsSection
      :title="t('Settings.Storage Settings.History Data')"
      :icon="['fas', 'clock-rotate-left']"
    >
      <FtDataScopeNotice storage />
      <StorageItem
        v-if="USING_ELECTRON"
        :icon="['fas', 'film']"
        :title="t('Settings.Privacy Settings.Cache Video Metadata')"
        :size="sizeText('videoMetadata')"
        :description="t('Settings.Storage Settings.Video Metadata Description')"
        location="video-metadata-cache.sqlite"
      >
        <template #setting>
          <FtToggleSwitch
            :label="t('Settings.Privacy Settings.Cache Video Metadata')"
            :tooltip="t('Settings.Privacy Settings.Cache Video Metadata Tooltip')"
            compact
            :default-value="enableVideoMetadataCache"
            setting-key="enableVideoMetadataCache"
            @change="enableVideoMetadataCache = $event"
          />
        </template>
        <FtButton
          :label="t('Settings.Privacy Settings.Clear Video Metadata Cache')"
          theme="destructive"
          variant="outlined"
          :icon="['fas', 'trash']"
          :disabled="isUsageEmpty('videoMetadata')"
          @click="requestCleanup('video-metadata')"
        />
      </StorageItem>
      <StorageItem
        :icon="['fas', 'clock-rotate-left']"
        :title="t('Settings.Storage Settings.Watch History')"
        :size="storedDataSizeText('history', 'watchStats')"
        :description="t('Settings.Storage Settings.Watch History Description')"
        :location="storedDataLocation('history.sqlite, watch-stats.sqlite')"
      >
        <FtButton
          :label="t('Settings.Privacy Settings.Remove Watch History')"
          theme="destructive"
          variant="outlined"
          :icon="['fas', 'trash']"
          @click="requestCleanup('watch-history')"
        />
        <FtButton
          :label="t('Settings.Storage Settings.Clear Watch Statistics')"
          theme="destructive"
          variant="outlined"
          :icon="['fas', 'trash']"
          @click="requestCleanup('watch-statistics')"
        />
      </StorageItem>
      <StorageItem
        :icon="['fas', 'thumbs-up']"
        :title="t('Settings.Storage Settings.Recommendation Data')"
        :size="storedDataSizeText('recommendations')"
        :description="t('Settings.Storage Settings.Recommendation Data Description')"
        :location="storedDataLocation('recommendations.sqlite')"
      >
        <FtButton
          :label="t('Home Page.Reset recommendations')"
          theme="destructive"
          variant="outlined"
          :icon="['fas', 'arrow-rotate-left']"
          @click="requestCleanup('recommendations')"
        />
      </StorageItem>
      <StorageItem
        :icon="['fas', 'magnifying-glass']"
        :title="t('Settings.Storage Settings.Search History')"
        :size="storedDataSizeText('searchHistory')"
        :description="t('Settings.Storage Settings.Search History Description')"
        :location="storedDataLocation('search-history.sqlite')"
      >
        <FtButton
          :label="t('Settings.Storage Settings.Delete Search History')"
          theme="destructive"
          variant="outlined"
          :icon="['fas', 'trash']"
          @click="requestCleanup('search-history')"
        />
      </StorageItem>
    </FtSettingsSection>

    <FtSettingsSection
      :title="t('Settings.Storage Settings.Other User Data')"
      :icon="['fas', 'folder-open']"
    >
      <StorageItem
        :icon="['fas', 'users']"
        :title="t('Settings.Storage Settings.Subscriptions And Profiles')"
        :size="storedDataSizeText('profiles')"
        :description="t('Settings.Storage Settings.Subscriptions And Profiles Description')"
        :location="storedDataLocation('profiles.sqlite')"
      >
        <FtButton
          :label="t('Settings.Privacy Settings.Remove All Subscriptions / Profiles')"
          theme="destructive"
          variant="outlined"
          :icon="['fas', 'trash']"
          @click="requestCleanup('subscriptions-profiles')"
        />
      </StorageItem>
      <StorageItem
        :icon="['fas', 'bookmark']"
        :title="t('Playlists')"
        :size="storedDataSizeText('playlists')"
        :description="t('Settings.Storage Settings.Playlists Description')"
        :location="storedDataLocation('playlists.sqlite')"
      >
        <FtButton
          :label="t('Settings.Privacy Settings.Remove All Playlists')"
          theme="destructive"
          variant="outlined"
          :icon="['fas', 'trash']"
          @click="requestCleanup('playlists')"
        />
      </StorageItem>
      <StorageItem
        :icon="['fas', 'thumbtack']"
        :title="t('Settings.Storage Settings.Comment Pins')"
        :size="storedDataSizeText('commentPins')"
        :description="t('Settings.Storage Settings.Comment Pins Description')"
        :location="storedDataLocation('comment-pins.sqlite')"
      />
      <StorageItem
        :icon="['fas', 'gear']"
        :title="t('Settings.Storage Settings.Settings Data')"
        :size="storedDataSizeText('settings')"
        :description="t('Settings.Storage Settings.Settings Data Description')"
        :location="storedDataLocation('settings.sqlite, sync-snapshot.sqlite, account-ratings.sqlite, themes/')"
      >
        <FtButton
          v-if="USING_ELECTRON"
          :label="t('Settings.Data Settings.Open Profile Directory')"
          :icon="['fas', 'folder-open']"
          @click="openProfileDirectory"
        />
      </StorageItem>
      <StorageItem
        :icon="['fas', 'horizontal-tabs']"
        :title="t('Settings.Storage Settings.Tab Sessions')"
        :size="storedDataSizeText('tabSessions')"
        :description="t('Settings.Storage Settings.Tab Sessions Description')"
        :location="storedDataLocation('tab-session.sqlite, closed-windows.json')"
      />
      <StorageItem
        :icon="['fas', 'calendar-days']"
        :title="t('Settings.Storage Settings.Live Reminders')"
        :size="storedDataSizeText('liveReminders')"
        :description="t('Settings.Storage Settings.Live Reminders Description')"
        :location="storedDataLocation('live-reminders.sqlite')"
      />
    </FtSettingsSection>

    <FtSettingsSection
      :title="t('Settings.Storage Settings.Factory Reset')"
      hide-title
    >
      <StorageItem
        :icon="['fas', 'arrow-rotate-left']"
        :title="t('Settings.Storage Settings.Factory Reset')"
        :description="t('Settings.Storage Settings.Factory Reset Description')"
      >
        <FtButton
          :label="t('Settings.Data Settings.Export backup')"
          :icon="['fas', 'export']"
          @click="openDataSettings"
        />
        <FtButton
          :label="t('Settings.Storage Settings.Factory Reset')"
          theme="destructive"
          variant="outlined"
          :icon="['fas', 'arrow-rotate-left']"
          :disabled="cleanupInProgress"
          @click="requestCleanup('factory-reset')"
        />
      </StorageItem>
    </FtSettingsSection>

    <FtPrompt
      v-if="pendingAction !== null"
      autosize
      :label="cleanupPrompt.label"
      :extra-labels="cleanupPrompt.extraLabels"
      :option-names="[cleanupPrompt.confirm, t('Cancel')]"
      :option-values="['confirm', 'cancel']"
      :option-icons="[cleanupPrompt.icon ?? ['fas', 'trash'], ['fas', 'xmark']]"
      is-first-option-destructive
      @click="handleCleanupPrompt"
    />
  </div>
</template>

<script setup>
import { ytDlp } from '../../../helpers/ytDlp'
import { isAppHidden } from '../../../helpers/appVisibility.js'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../../FtButton/FtButton.vue'
import FtPrompt from '../../FtPrompt/FtPrompt.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtDataScopeNotice from '../../FtDataScopeNotice/FtDataScopeNotice.vue'
import FtSlider from '../../FtSlider/FtSlider.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import FtTooltip from '../../FtTooltip/FtTooltip.vue'
import StorageItem from './StorageItem.vue'

import { MAIN_PROFILE_ID } from '../../../../constants'
import { compactAllDatastores } from '../../../../datastores/handlers/index'
import {
  MAX_YT_DLP_PLAYBACK_CACHE_MAX_ENTRY_SIZE_MB,
  MIN_YT_DLP_PLAYBACK_CACHE_MAX_ENTRY_SIZE_MB,
  normalizeYtDlpPlaybackCacheMaxEntrySize
} from '../../../../ytDlpPlaybackCacheSettings'
import { clearAndroidCache, getAndroidStorageUsage } from '../../../helpers/androidStorage'
import { factoryReset } from '../../../helpers/factoryReset'
import { clearFeedCache } from '../../../helpers/feedCacheStore'
import { clearChannelIndex, getChannelIndexStats } from '../../../helpers/channelIndex'
import { clearCapacitorTabImages } from '../../../tabs/capacitorTabPreviews'
import { getStoredTabImagesSize } from '../../../tabs/capacitorTabImageStorage'
import { formatBytes } from '../../../helpers/fileSize'
import { supportsYtDlp } from '../../../helpers/ytDlpCapabilities'
import { invalidateAllYtDlpPlaybackSources } from '../../../helpers/player/ytDlpPlayback'
import { deleteAllTranslationModels, getStoredTranslationFiles } from '../../../helpers/translation/deviceTranslation'
import { showToast } from '../../../helpers/utils'
import store from '../../../store/index'
import { useSetting } from '../../../composables/useSetting'

const { locale, t } = useI18n()
const USING_ELECTRON = !!process.env.IS_ELECTRON
const IS_CAPACITOR = !!process.env.IS_CAPACITOR
const SUPPORTS_STORAGE_USAGE = USING_ELECTRON || IS_CAPACITOR
const usage = ref({})
const downloads = ref([])
const hoveredChartKey = ref(null)
const focusedChartKey = ref(null)
const isRefreshing = ref(false)
const cleanupInProgress = ref(false)
const hasLoadedUsage = ref(false)
const pendingAction = ref(null)
let removeVideoMetadataCacheClearedListener = null

const finishedDownloads = computed(() => downloads.value.filter(download => (
  ['completed', 'failed', 'cancelled', 'skipped'].includes(download.status)
)))
const downloadedMediaBytes = computed(() => downloads.value.reduce((total, download) => (
  total + (download.sizeBytes ?? 0)
), 0))
const downloadedMediaText = computed(() => hasLoadedUsage.value
  ? formatBytes(downloadedMediaBytes.value)
  : t('Settings.Storage Settings.Calculating'))
const sessionSearchCount = computed(() => store.getters.getSessionSearchHistory.length)
const ytDlpPlaybackCacheMaxEntrySize = computed(() => (
  normalizeYtDlpPlaybackCacheMaxEntrySize(store.getters.getYtDlpPlaybackCacheMaxEntrySize)
))
const downloadFolderLocation = computed(() => (
  store.getters.getYtDlpDownloadFolderPath || t('Settings.Storage Settings.Selected Download Folders')
))

function sumSizeText(...keys) {
  if (!hasLoadedUsage.value) return t('Settings.Storage Settings.Calculating')
  if (keys.some(key => !Number.isFinite(usage.value[key]))) {
    return t('Settings.Storage Settings.Not Available')
  }
  return formatBytes(keys.reduce((total, key) => total + usage.value[key], 0))
}

function sizeText(key) {
  return sumSizeText(key)
}

function storedDataSizeText(...keys) {
  // The apps measure the library databases, but not all data kept in WebView storage.
  return IS_CAPACITOR && hasLoadedUsage.value && keys.some(key => !Number.isFinite(usage.value[key]))
    ? t('Settings.Storage Settings.Included In Category', {
        category: t('Settings.Storage Settings.Browser Runtime Data')
      })
    : sumSizeText(...keys)
}

function storedDataLocation(electronLocation) {
  return USING_ELECTRON ? electronLocation : ''
}

function isUsageEmpty(...keys) {
  return hasLoadedUsage.value &&
    keys.every(key => Number.isFinite(usage.value[key])) &&
    keys.reduce((total, key) => total + usage.value[key], 0) === 0
}

const playbackCachesText = computed(() => sumSizeText('ytDlpPlayback', 'playerCache'))
// The parts with a segment of their own. The rest share one, so that the chart stays readable at a glance.
const MAX_CHART_PARTS = 7
// The parts that the desktop and the mobile apps share, named like their items below the chart. In
// every app, the usually largest parts keep their color, and the others take those that are left.
const commonParts = computed(() => [
  chartPart('channel-index', t('Settings.Storage Settings.Channel Index'), ['channelIndex'], { color: 1 }),
  chartPart('video-metadata', t('Settings.Privacy Settings.Cache Video Metadata'), ['videoMetadata'], { color: 2 }),
  chartPart('watch-history', t('Settings.Storage Settings.Watch History'), ['history', 'watchStats'], { color: 5 }),
  chartPart('language-models', t('Settings.Storage Settings.Language Models'), ['languageModels'], { color: 4 }),
  chartPart('tab-images', t('Settings.Storage Settings.Tab Image Cache'), ['tabPreviews']),
  chartPart('recommendations', t('Settings.Storage Settings.Recommendation Data'), ['recommendations']),
  chartPart('search-history', t('Settings.Storage Settings.Search History'), ['searchHistory']),
  chartPart('profiles', t('Settings.Storage Settings.Subscriptions And Profiles'), ['profiles']),
  chartPart('playlists', t('Playlists'), ['playlists']),
  chartPart('comment-pins', t('Settings.Storage Settings.Comment Pins'), ['commentPins']),
  chartPart('settings', t('Settings.Storage Settings.Settings Data'), ['settings']),
  chartPart('tab-sessions', t('Settings.Storage Settings.Tab Sessions'), ['tabSessions']),
  chartPart('live-reminders', t('Settings.Storage Settings.Live Reminders'), ['liveReminders'])
])
const chartParts = computed(() => {
  if (IS_CAPACITOR) {
    // The subscription cache is in the WebView's storage, where its size is not always known.
    const hasSubscriptionCacheSize = Number.isFinite(usage.value.subscriptionCache)
    const parts = [
      ...commonParts.value,
      ...(process.env.IS_IOS ? [chartPart('app-folder', t('Downloads.App Folder'), ['appFolder'], { color: 6 })] : []),
      chartPart('downloads', t('Settings.Storage Settings.Unfinished Downloads'), ['unfinishedDownloads'], {
        hint: t('Settings.Storage Settings.Unfinished Downloads Description'),
        ...(!process.env.IS_IOS && { color: 6 })
      }),
      chartPart('browser-caches', t('Settings.Storage Settings.Browser Caches'), ['androidCache'], {
        hint: t('Settings.Storage Settings.Browser Caches Hint'),
        color: 3
      }),
      ...(hasSubscriptionCacheSize ? [subscriptionCachePart()] : []),
      chartPart('download-tools', t('Settings.Storage Settings.Download Tools'), ['downloadTools'], {
        hint: t('Settings.Storage Settings.Download Tools Hint')
      }),
      hasSubscriptionCacheSize
        ? browserRuntimePart(['webViewData'], ['languageModels', 'indexedDbSubscriptionCache'], t('Settings.Storage Settings.Browser Runtime Data Hint'))
        : browserRuntimePart(['webViewData', 'feedCache'], ['languageModels'], t('Settings.Storage Settings.WebView Data Hint'))
    ]
    return [...parts, otherAppFilesPart(parts)]
  }
  return [
    ...commonParts.value,
    {
      key: 'downloads',
      label: t('Settings.Storage Settings.Downloaded Media'),
      bytes: downloadedMediaBytes.value,
      exact: true,
      color: 6
    },
    chartPart('download-records', t('Settings.Storage Settings.Download History Records'), ['downloadRecords']),
    subscriptionCachePart(),
    chartPart('http-cache', t('Settings.Storage Settings.HTTP Cache'), ['httpCache'], { color: 3 }),
    chartPart('browser-caches', t('Settings.Storage Settings.Browser Caches'), ['browserCacheData'], {
      hint: t('Settings.Storage Settings.Other Browser Caches Hint')
    }),
    chartPart('playback-caches', t('Settings.Storage Settings.Playback Caches'), ['ytDlpPlayback', 'playerCache']),
    chartPart('download-tools', t('Settings.Storage Settings.Download Tools'), ['downloadTools'], {
      hint: t('Settings.Storage Settings.Managed Download Tools Hint')
    }),
    browserRuntimePart(['browserRuntimeData'], ['languageModels'], t('Settings.Storage Settings.Browser Runtime Data Hint')),
    chartPart('other-profile-files', t('Settings.Storage Settings.Other Profile Files'), ['otherProfileData'], {
      hint: t('Settings.Storage Settings.Other Profile Files Hint')
    })
  ]
})
const chartTotalBytes = computed(() => sumBytes(chartParts.value))
/** The largest parts by size, then one item for all others, whose hint lists them */
const chartItems = computed(() => {
  if (!hasLoadedUsage.value) return []
  const parts = chartParts.value
    .filter(part => part.bytes > 0 || !part.exact)
    .sort((a, b) => b.bytes - a.bytes)
  // Parts of unknown size have nothing to draw.
  const shownCount = Math.min(MAX_CHART_PARTS, parts.filter(part => part.bytes > 0).length)
  const rest = parts.slice(shownCount)
  const lastItems = rest.length > 1
    ? [{
        key: 'everything-else',
        label: t('Settings.Storage Settings.Everything Else'),
        hint: rest.map(part => `${part.label}: ${partSizeText(part)}`).join('\n'),
        bytes: sumBytes(rest),
        exact: rest.every(part => part.exact)
      }]
    : rest
  const shown = parts.slice(0, shownCount)
  const freeColors = Array.from({ length: MAX_CHART_PARTS }, (_, index) => index + 1)
    .filter(color => shown.every(part => part.color !== color))
  return [
    ...shown.map(part => ({ ...part, color: part.color ?? freeColors.shift() })),
    ...lastItems.map(item => ({ ...item, color: 'rest' }))
  ].map(part => {
    const size = partSizeText(part)
    const percentage = part.bytes > 0 ? formatChartPercentage(part.bytes, chartTotalBytes.value) : ''
    return {
      ...part,
      color: `var(--storage-chart-${part.color})`,
      size,
      percentage,
      ariaLabel: [part.label, size, percentage].filter(Boolean).join(', ')
    }
  })
})
const chartSegments = computed(() => chartItems.value.filter(item => item.bytes > 0))
const activeChartKey = computed(() => hoveredChartKey.value ?? focusedChartKey.value)
const chartTotalIsExact = computed(() => chartParts.value.every(part => part.exact))
const chartTotalText = computed(() => hasLoadedUsage.value
  ? chartTotalIsExact.value
    ? formatBytes(chartTotalBytes.value)
    : t('Settings.Storage Settings.At Least', { size: formatBytes(chartTotalBytes.value) })
  : t('Settings.Storage Settings.Calculating'))
const chartAriaLabel = computed(() => {
  if (!hasLoadedUsage.value) {
    return `${t('Settings.Storage Settings.Storage Breakdown')}: ${t('Settings.Storage Settings.Calculating')}`
  }
  const values = chartItems.value.map(item => (
    `${item.label}: ${item.size}${item.percentage ? `, ${item.percentage}` : ''}`
  ))
  return `${t('Settings.Storage Settings.Storage Breakdown')}. ${values.join('; ')}`
})

function sumBytes(parts) {
  return parts.reduce((total, part) => total + part.bytes, 0)
}

function chartUsage(keys) {
  return {
    bytes: keys.reduce((total, key) => (
      total + (Number.isFinite(usage.value[key]) ? usage.value[key] : 0)
    ), 0),
    exact: keys.every(key => Number.isFinite(usage.value[key]))
  }
}

/**
 * @param {string} key
 * @param {string} label
 * @param {string[]} usageKeys
 * @param {{ hint?: string, color?: number }} [options]
 */
function chartPart(key, label, usageKeys, options) {
  return { key, label, ...chartUsage(usageKeys), ...options }
}

function subscriptionCachePart() {
  return chartPart('subscription-cache', t('Settings.Storage Settings.Subscription Feed Cache'), ['subscriptionCache'], { color: 7 })
}

/**
 * The browser storage without what it holds of other parts, such as the
 * language models in the origin private file system.
 * @param {string[]} usageKeys
 * @param {string[]} otherPartsKeys
 * @param {string} hint
 */
function browserRuntimePart(usageKeys, otherPartsKeys, hint) {
  const part = chartPart('browser-runtime', t('Settings.Storage Settings.Browser Runtime Data'), usageKeys, { hint })
  // Unlisted models stay in the browser storage, whose size is still exact then.
  return { ...part, bytes: Math.max(0, part.bytes - chartUsage(otherPartsKeys).bytes) }
}

/**
 * The app data that no other part shows
 * @param {{ key: string, bytes: number, exact: boolean }[]} parts
 */
function otherAppFilesPart(parts) {
  // The cache and the app's folder in Files are not part of the app data.
  const appData = parts.filter(part => !['app-folder', 'browser-caches'].includes(part.key))
  const total = chartUsage(['androidAppData'])
  // Unmeasured parts would make the rest an upper bound, not a size. Unlisted
  // models count as browser storage.
  const exact = total.exact && appData.every(part => part.exact || part.key === 'language-models')
  return {
    key: 'other-app-files',
    label: t('Settings.Storage Settings.Other App Files'),
    hint: t('Settings.Storage Settings.Other App Files Hint'),
    bytes: exact ? Math.max(0, total.bytes - sumBytes(appData)) : 0,
    exact
  }
}

function partSizeText(part) {
  if (part.exact) return formatBytes(part.bytes)
  return part.bytes > 0
    ? t('Settings.Storage Settings.At Least', { size: formatBytes(part.bytes) })
    : t('Settings.Storage Settings.Not Available')
}

function formatChartPercentage(bytes, total) {
  const format = new Intl.NumberFormat(locale.value, {
    style: 'percent',
    maximumFractionDigits: 1
  })
  const share = bytes / total
  return share < 0.001 ? `<${format.format(0.001)}` : format.format(share)
}

const enableVideoMetadataCache = useSetting('enableVideoMetadataCache')
const profileList = computed(() => store.getters.getProfileList)

const cleanupPrompt = computed(() => {
  const prompts = {
    'download-records': {
      label: t('Settings.Storage Settings.Clear Download History Confirmation'),
      extraLabels: [t('Settings.Storage Settings.Download Files Stay On Disk')],
      confirm: t('Settings.Storage Settings.Clear Records')
    },
    'subscription-cache': {
      label: t('Settings.Storage Settings.Clear Subscription Feed Cache Confirmation'),
      extraLabels: [t('Settings.Storage Settings.Subscription Feed Cache Effect')],
      confirm: t('Settings.Storage Settings.Clear Cache')
    },
    'channel-index': {
      label: t('Settings.Storage Settings.Clear Channel Index Confirmation'),
      extraLabels: [t('Settings.Storage Settings.Channel Index Effect')],
      confirm: t('Settings.Storage Settings.Clear Cache')
    },
    'session-search': {
      label: t('Settings.Storage Settings.Clear Session Search Cache Confirmation'),
      extraLabels: [t('Settings.Storage Settings.Session Search Cache Effect')],
      confirm: t('Settings.Storage Settings.Clear Cache')
    },
    'http-cache': {
      label: t('Settings.Storage Settings.Clear HTTP Cache Confirmation'),
      extraLabels: [t('Settings.Storage Settings.HTTP Cache Effect')],
      confirm: t('Settings.Storage Settings.Clear Cache')
    },
    'android-cache': {
      label: t('Settings.Storage Settings.Clear Android Cache Confirmation'),
      extraLabels: [t('Settings.Storage Settings.HTTP Cache Effect')],
      confirm: t('Settings.Storage Settings.Clear Cache')
    },
    'partial-downloads': {
      label: t('Settings.Storage Settings.Delete Partial Files Confirmation'),
      extraLabels: [t('Settings.Storage Settings.Delete Partial Files Effect')],
      confirm: t('Yes, Delete')
    },
    'tab-previews': {
      label: t('Settings.Storage Settings.Clear Tab Image Cache Confirmation'),
      extraLabels: [t('Settings.Storage Settings.Tab Image Cache Effect')],
      confirm: t('Settings.Storage Settings.Clear Cache')
    },
    'language-models': {
      label: t('Settings.Storage Settings.Delete Language Models Confirmation'),
      extraLabels: [t('Settings.Storage Settings.Delete Language Models Effect')],
      confirm: t('Yes, Delete')
    },
    'playback-caches': {
      label: t('Settings.Storage Settings.Clear Playback Caches Confirmation'),
      extraLabels: [t('Settings.Storage Settings.Playback Caches Effect')],
      confirm: t('Settings.Storage Settings.Clear Cache')
    },
    'video-metadata': {
      label: t('Settings.Privacy Settings.Are you sure you want to clear the video metadata cache?'),
      extraLabels: [
        t('Settings.Storage Settings.Video Metadata Effect'),
        // Removed videos live in the same database, including the kept ones, even with tracking off
        ...(USING_ELECTRON ? [t('Settings.Storage Settings.Removed Videos Effect')] : [])
      ],
      confirm: t('Yes, Delete')
    },
    'watch-history': {
      label: t('Settings.Privacy Settings.Are you sure you want to remove your entire watch history?'),
      extraLabels: [t('Settings.Storage Settings.Watch History Effect')],
      confirm: t('Yes, Delete')
    },
    'watch-statistics': {
      label: t('Settings.Storage Settings.Clear Watch Statistics Confirmation'),
      extraLabels: [t('Settings.Storage Settings.Watch Statistics Effect')],
      confirm: t('Yes, Delete')
    },
    recommendations: {
      label: t('Settings.Storage Settings.Reset Recommendations Confirmation'),
      extraLabels: [t('Settings.Storage Settings.Reset Recommendations Effect')],
      confirm: t('Home Page.Reset recommendations'),
      icon: ['fas', 'arrow-rotate-left']
    },
    'search-history': {
      label: t('Settings.Storage Settings.Delete Search History Confirmation'),
      extraLabels: [t('Settings.Storage Settings.Search History Effect')],
      confirm: t('Yes, Delete')
    },
    'subscriptions-profiles': {
      label: t('Settings.Privacy Settings["Are you sure you want to remove all subscriptions and profiles?  This cannot be undone."]'),
      extraLabels: [t('Settings.Storage Settings.Subscriptions And Profiles Effect')],
      confirm: t('Yes, Delete')
    },
    playlists: {
      label: t('Settings.Privacy Settings.Are you sure you want to remove all your playlists?'),
      extraLabels: [t('Settings.Storage Settings.Playlists Effect')],
      confirm: t('Yes, Delete')
    },
    'factory-reset': {
      label: t('Settings.Storage Settings.Factory Reset Confirmation'),
      extraLabels: [
        t('Settings.Storage Settings.Factory Reset Description'),
        t('Settings.Storage Settings.Factory Reset Warning'),
        // The desktop app and the web page start again by themselves.
        ...(IS_CAPACITOR ? [t('Settings.Storage Settings.Factory Reset Closing Hint')] : [])
      ],
      confirm: t('Settings.Storage Settings.Factory Reset'),
      icon: ['fas', 'arrow-rotate-left']
    }
  }
  return prompts[pendingAction.value] ?? { label: '', extraLabels: [], confirm: t('Yes, Delete') }
})

/** The number of channels the channel index holds, see src/channelIndex.js */
const channelIndexChannels = ref(0)
// Playlists can be saved without their channel, and unknown stats keep clearing available
const channelIndexEmpty = ref(false)

/** @type {Promise<void> | null} */
let refreshing = null
/** @type {Promise<void> | null} */
let queuedRefresh = null

/**
 * Measures the storage again. While a measurement runs, it measures once more
 * afterwards, as the running one can miss a cleanup that finished meanwhile.
 * @returns {Promise<void>}
 */
function refreshUsage() {
  if (refreshing) {
    queuedRefresh ??= refreshing.then(() => {
      queuedRefresh = null
      return refreshUsage()
    })
    return queuedRefresh
  }
  refreshing = measureUsage().finally(() => {
    refreshing = null
  })
  return refreshing
}

async function measureUsage() {
  isRefreshing.value = true
  getChannelIndexStats()
    .then((stats) => {
      channelIndexChannels.value = stats.channels
      channelIndexEmpty.value = stats.documents === 0
    })
    .catch(error => console.error(error))
  // Every build keeps them in the origin private file system, which the apps don't list.
  const languageModels = getStoredTranslationFiles()
    .then(({ models, engineSize }) => models.reduce((total, model) => total + model.size, engineSize))
    .catch((error) => {
      console.error('Could not measure the language models', error)
      return null
    })
  try {
    if (USING_ELECTRON) {
      const [nextUsage, nextDownloads] = await Promise.all([
        window.ftElectron.storage.getUsage(),
        ytDlp.ytDlpListDownloads()
      ])
      usage.value = { ...nextUsage, languageModels: await languageModels }
      downloads.value = nextDownloads
    } else if (IS_CAPACITOR) {
      const [androidUsage, tabPreviews] = await Promise.all([
        getAndroidStorageUsage(),
        getStoredTabImagesSize().catch(() => null)
      ])
      usage.value = { ...androidUsage, tabPreviews, languageModels: await languageModels }
    } else {
      usage.value = { languageModels: await languageModels }
    }
  } catch (error) {
    console.error('Failed to calculate storage usage', error)
    showToast({
      message: t('Settings.Storage Settings.Failed To Read Storage'),
      icon: ['fas', 'circle-exclamation']
    })
  } finally {
    hasLoadedUsage.value = true
    isRefreshing.value = false
  }
}

function requestCleanup(action) {
  if (cleanupInProgress.value) return
  pendingAction.value = action
}

async function compactAndRefresh() {
  try {
    if (USING_ELECTRON) {
      await requireCleanupSuccess(window.ftElectron.storage.compactDatabases())
    } else if (IS_CAPACITOR) {
      const results = await compactAllDatastores()
      await requireCleanupSuccess(results.every(result => result.status === 'fulfilled'))
    }
  } finally {
    await refreshUsage()
  }
}

async function requireCleanupSuccess(cleanup) {
  if (!await cleanup) throw new Error('Cleanup request was rejected')
}

async function performCleanup(action) {
  switch (action) {
    case 'download-records': {
      const ids = finishedDownloads.value.map(download => download.id)
      await requireCleanupSuccess(ytDlp.ytDlpClearDownloads(ids))
      ids.forEach(id => store.commit('removeYtDlpDownload', id))
      break
    }
    case 'subscription-cache':
      await Promise.all([
        requireCleanupSuccess(store.dispatch('clearSubscriptionsCache')),
        clearFeedCache()
      ])
      break
    case 'channel-index':
      await clearChannelIndex()
      break
    case 'session-search':
      await store.dispatch('clearSessionSearchHistory')
      break
    case 'http-cache':
      await requireCleanupSuccess(window.ftElectron.storage.clear('http-cache'))
      break
    case 'android-cache':
      await requireCleanupSuccess(clearAndroidCache())
      break
    case 'partial-downloads':
      await requireCleanupSuccess(ytDlp.ytDlpDeletePartialFiles())
      break
    case 'tab-previews':
      if (IS_CAPACITOR) {
        await clearCapacitorTabImages()
      } else {
        await requireCleanupSuccess(window.ftElectron.storage.clear('tab-previews'))
      }
      break
    case 'language-models':
      await deleteAllTranslationModels()
      break
    case 'playback-caches':
      await Promise.all([
        requireCleanupSuccess(invalidateAllYtDlpPlaybackSources()),
        requireCleanupSuccess(window.ftElectron.storage.clear('player-cache'))
      ])
      break
    case 'video-metadata':
      await requireCleanupSuccess(window.ftElectron.videoMetadataCache.clear())
      break
    case 'watch-history':
      await requireCleanupSuccess(store.dispatch('removeAllHistory'))
      break
    case 'watch-statistics':
      await requireCleanupSuccess(store.dispatch('clearWatchStats'))
      break
    case 'recommendations':
      await store.dispatch('resetRecommendations')
      break
    case 'search-history':
      await requireCleanupSuccess(store.dispatch('removeAllSearchHistoryEntries'))
      break
    case 'subscriptions-profiles':
      await removeSubscriptionsAndProfiles()
      break
    case 'playlists':
      await requireCleanupSuccess(store.dispatch('removeAllPlaylists'))
      // Recreate the default playlists as on a fresh start; the first one becomes the quick bookmark target.
      await store.dispatch('grabAllPlaylists')
      break
  }
}

async function runCleanup(action) {
  try {
    await performCleanup(action)
  } finally {
    await compactAndRefresh()
  }
  showToast({
    message: t('Settings.Storage Settings.Cleanup Complete'),
    icon: ['fas', 'trash']
  })
}

async function handleCleanupPrompt(option) {
  const action = pendingAction.value
  pendingAction.value = null
  if (option !== 'confirm' || action === null) return

  cleanupInProgress.value = true
  try {
    if (action === 'factory-reset') await factoryReset()
    else await runCleanup(action)
  } catch (error) {
    console.error(`Failed to clean storage category ${action}`, error)
    showToast({
      message: action === 'video-metadata'
        ? t('Settings.Privacy Settings.Failed to clear video metadata cache')
        : t('Settings.Storage Settings.Cleanup Failed'),
      icon: ['fas', 'circle-exclamation']
    })
  } finally {
    cleanupInProgress.value = false
  }
}

/**
 * Clears the cached feeds of the channels of `roots` that no other profile
 * follows. It runs before their subscriptions go, so a failure leaves both
 * for the retry.
 * @param {object[]} roots profiles that hold every channel of their data
 */
async function clearCachedFeedsOf(roots) {
  const cleared = new Set(roots.map(profile => profile._id))
  const followedElsewhere = new Set(profileList.value
    .filter((profile, index) => (index === 0 || profile.separate === true) && !cleared.has(profile._id))
    .flatMap(profile => profile.subscriptions.map(channel => channel.id)))
  const channelIds = roots.flatMap(profile => profile.subscriptions.map(channel => channel.id))
  await requireCleanupSuccess(store.dispatch('clearSubscriptionsCacheForManyChannels', channelIds.filter(id => !followedElsewhere.has(id))))
}

// Like the other deletions, this only affects the active profile's data:
// a separate profile's own subscriptions, or the profiles that share theirs.
async function removeSubscriptionsAndProfiles() {
  if (store.getters.getActiveDataScope !== null) {
    const profile = store.getters.getActiveProfile
    await clearCachedFeedsOf([profile])
    // Only the channels go, so details saved meanwhile, such as bookmarks, stay.
    await requireCleanupSuccess(store.dispatch('removeChannelFromProfiles', {
      channelIds: profile.subscriptions.map(channel => channel.id),
      profileIds: [profile._id],
    }))
    return
  }
  // Separate profiles keep the cached feeds of channels they follow too.
  const hasSeparateProfiles = profileList.value.some(profile => profile.separate === true)
  if (hasSeparateProfiles) await clearCachedFeedsOf([profileList.value[0]])
  await store.dispatch('updateActiveProfile', MAIN_PROFILE_ID)
  const cleanupResults = await Promise.all(profileList.value.filter(profile => profile.separate !== true).map(profile => {
    if (profile._id === MAIN_PROFILE_ID) {
      return store.dispatch('updateProfile', { ...profile, subscriptions: [] })
    }
    return store.dispatch('removeProfile', profile._id)
  }))
  await requireCleanupSuccess(cleanupResults.every(Boolean))
  if (!hasSeparateProfiles) await requireCleanupSuccess(store.dispatch('clearSubscriptionsCache'))
}

function openDownloads() {
  store.dispatch('showSettingsViewFromSettings', 'downloads')
}

function openLanguageSettings() {
  store.commit('setSettingsWindowSection', 'general-language')
}

function openDataSettings() {
  store.commit('setSettingsWindowSection', { section: 'data', tab: 'data' })
}

function openProfileDirectory() {
  window.ftElectron.openProfileDirectory()
}

function refreshWhenVisible() {
  if (!isAppHidden()) refreshUsage()
}

onMounted(async () => {
  if (USING_ELECTRON) {
    removeVideoMetadataCacheClearedListener = window.ftElectron.videoMetadataCache.onCleared(() => {
      if (!cleanupInProgress.value) refreshUsage()
    })
  }
  if (SUPPORTS_STORAGE_USAGE) {
    document.addEventListener('visibilitychange', refreshWhenVisible)
  }
  await refreshUsage()
})

onBeforeUnmount(() => {
  removeVideoMetadataCacheClearedListener?.()
  document.removeEventListener('visibilitychange', refreshWhenVisible)
})
</script>

<style scoped src="./StorageSettings.css" />
