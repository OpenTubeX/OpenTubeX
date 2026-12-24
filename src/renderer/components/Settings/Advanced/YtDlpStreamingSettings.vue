<template>
  <FtSettingsSection
    :title="t('Settings.Player Settings.yt-dlp Streaming')"
    :icon="['fas', 'terminal']"
  >
    <div class="settingsRows">
      <FtSettingsRow
        :title="t('Settings.Player Settings.Parallel Segment Loading')"
        :tooltip="t('Tooltips.Player Settings.Parallel Segment Loading')"
        :icon="['fas', 'bars-progress']"
        performance-impact-key="segmentPrefetchLimit"
      >
        <FtSlider
          hide-label
          :label="t('Settings.Player Settings.Parallel Segment Loading')"
          :default-value="segmentPrefetchLimit"
          setting-key="segmentPrefetchLimit"
          :min-value="DEFAULT_SEGMENT_PREFETCH_LIMIT"
          :max-value="MAX_SEGMENT_PREFETCH_LIMIT"
          :step="1"
          @change="segmentPrefetchLimit = $event"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.Player Settings.Upcoming Videos to Preload')"
        :tooltip="t('Tooltips.Player Settings.Upcoming Videos to Preload')"
        :icon="['fas', 'play-next']"
        performance-impact-key="ytDlpPreloadCount"
      >
        <FtSlider
          hide-label
          :label="t('Settings.Player Settings.Upcoming Videos to Preload')"
          :default-value="ytDlpPreloadCount"
          setting-key="ytDlpPreloadCount"
          :min-value="0"
          :max-value="MAX_YT_DLP_PRELOAD_COUNT"
          :step="1"
          :min-value-label="t('Global.Off')"
          @change="ytDlpPreloadCount = $event"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="showRssPreloadCount"
        :title="t('Settings.Player Settings.Upcoming RSS Episodes to Preload')"
        :tooltip="t('Tooltips.Player Settings.Upcoming RSS Episodes to Preload')"
        :icon="['fas', 'podcast']"
        performance-impact-key="rssPreloadCount"
      >
        <FtSlider
          hide-label
          :label="t('Settings.Player Settings.Upcoming RSS Episodes to Preload')"
          :default-value="rssPreloadCount"
          setting-key="rssPreloadCount"
          :min-value="0"
          :max-value="MAX_YT_DLP_PRELOAD_COUNT"
          :step="1"
          :min-value-label="t('Global.Off')"
          @change="rssPreloadCount = $event"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.Player Settings.Concurrent Preloads')"
        :description="t('Settings.Player Settings.Concurrent Preloads Description')"
        :tooltip="t('Tooltips.Player Settings.Concurrent Preloads')"
        :icon="['fas', 'layer-group']"
      >
        <FtSlider
          hide-label
          :label="t('Settings.Player Settings.Concurrent Preloads')"
          :default-value="ytDlpPreloadConcurrency"
          setting-key="ytDlpPreloadConcurrency"
          :min-value="1"
          :max-value="MAX_YT_DLP_PRELOAD_CONCURRENCY"
          :step="1"
          @change="ytDlpPreloadConcurrency = $event"
        />
      </FtSettingsRow>
      <FtSettingSwitchRow
        setting="confirmLargePlaylistPreload"
        :title="t('Settings.Player Settings.Ask Before Preloading Large Playlists')"
        :description="t('Tooltips.Player Settings.Ask Before Preloading Large Playlists', { count: PLAYLIST_PRELOAD_CONFIRM_THRESHOLD })"
        :icon="['fas', 'list']"
      />
      <FtSettingSwitchRow
        v-if="IS_ANDROID"
        setting="pausePreloadingOnMeteredNetworks"
        :title="t('Settings.Player Settings.Pause Preloading on Metered Networks')"
        :description="t('Tooltips.Player Settings.Pause Preloading on Metered Networks')"
        :icon="['fas', 'signal']"
      />
    </div>
  </FtSettingsSection>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingSwitchRow from '../../FtSettingSwitchRow/FtSettingSwitchRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSlider from '../../FtSlider/FtSlider.vue'

import { useSetting } from '../../../composables/useSetting'
import { PLAYLIST_PRELOAD_CONFIRM_THRESHOLD } from '../../../../constants'
import {
  DEFAULT_SEGMENT_PREFETCH_LIMIT,
  MAX_SEGMENT_PREFETCH_LIMIT,
} from '../../../helpers/player/segmentPrefetch'
import {
  MAX_YT_DLP_PRELOAD_CONCURRENCY,
  MAX_YT_DLP_PRELOAD_COUNT,
} from '../../../helpers/player/ytDlpPlaybackPreload'

const { t } = useI18n()

const segmentPrefetchLimit = useSetting('segmentPrefetchLimit')
const ytDlpPreloadCount = useSetting('ytDlpPreloadCount')
const ytDlpPreloadConcurrency = useSetting('ytDlpPreloadConcurrency')
const rssPreloadCount = useSetting('rssPreloadCount')
const enableRssFeeds = useSetting('enableRssFeeds')
// iOS keeps no metadata of media from other sites to preload
const showRssPreloadCount = computed(() => !process.env.IS_IOS && enableRssFeeds.value)
// Only Android reports metered networks
const IS_ANDROID = !!process.env.IS_ANDROID

</script>
