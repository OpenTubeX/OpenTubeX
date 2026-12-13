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
          @change="updateSegmentPrefetchLimit"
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
          @change="updateYtDlpPreloadCount"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.Player Settings.Concurrent Preloads')"
        :description="t('Tooltips.Player Settings.Concurrent Preloads')"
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
          @change="updateYtDlpPreloadConcurrency"
        />
      </FtSettingsRow>
      <FtSettingsRow
        :title="t('Settings.Player Settings.Ask Before Preloading Large Playlists')"
        :description="t('Tooltips.Player Settings.Ask Before Preloading Large Playlists', { count: PLAYLIST_PRELOAD_CONFIRM_THRESHOLD })"
        :icon="['fas', 'list']"
      >
        <FtToggleSwitch
          :label="t('Settings.Player Settings.Ask Before Preloading Large Playlists')"
          hide-label
          :default-value="confirmLargePlaylistPreload"
          setting-key="confirmLargePlaylistPreload"
          @change="store.dispatch('updateConfirmLargePlaylistPreload', $event)"
        />
      </FtSettingsRow>
    </div>
  </FtSettingsSection>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSlider from '../../FtSlider/FtSlider.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'

import store from '../../../store/index'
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

const segmentPrefetchLimit = computed(() => store.getters.getSegmentPrefetchLimit)
const confirmLargePlaylistPreload = computed(() => store.getters.getConfirmLargePlaylistPreload)
const ytDlpPreloadCount = computed(() => store.getters.getYtDlpPreloadCount)
const ytDlpPreloadConcurrency = computed(() => store.getters.getYtDlpPreloadConcurrency)

function updateSegmentPrefetchLimit(value) {
  store.dispatch('updateSegmentPrefetchLimit', value)
}

function updateYtDlpPreloadCount(value) {
  store.dispatch('updateYtDlpPreloadCount', value)
}

function updateYtDlpPreloadConcurrency(value) {
  store.dispatch('updateYtDlpPreloadConcurrency', value)
}
</script>
