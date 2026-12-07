<template>
  <FtSettingsSection
    :title="t('Settings.External Software Settings.External Software Settings')"
    :icon="['fas', 'cube']"
  >
    <div class="externalSoftwareTools">
      <section
        class="externalSoftwareTool"
        aria-labelledby="yt-dlp-settings-heading"
      >
        <h4
          id="yt-dlp-settings-heading"
          class="externalSoftwareToolTitle"
        >
          <FtIcon :icon="['fas', 'download']" />
          {{ YT_DLP_NAME }}
        </h4>
        <div class="externalSoftwareToolControls">
          <FtSelect
            v-if="!IS_CAPACITOR"
            class="externalSoftwareSelect"
            :placeholder="t('Settings.External Software Settings.yt-dlp Source')"
            :value="ytDlpSource"
            setting-key="ytDlpSource"
            :select-names="sourceNames"
            :select-values="SOURCE_VALUES"
            :tooltip="t('Tooltips.External Software Settings.yt-dlp Source')"
            @change="updateYtDlpSource"
          />
          <FtSelect
            v-if="!IS_IOS && ytDlpSource === 'managed'"
            class="externalSoftwareSelect"
            :placeholder="t('Settings.External Software Settings.yt-dlp Channel')"
            :value="ytDlpChannel"
            setting-key="ytDlpChannel"
            :select-names="CHANNEL_NAMES"
            :select-values="CHANNEL_VALUES"
            :tooltip="t('Tooltips.External Software Settings.yt-dlp Channel')"
            :icon="['fas', 'download']"
            @change="updateYtDlpChannel"
          />
          <FtPathPicker
            v-else-if="!IS_IOS"
            class="externalSoftwarePath"
            :label="t('Settings.External Software Settings.yt-dlp Executable Path')"
            placeholder="yt-dlp"
            :value="ytDlpPath"
            :tooltip="t('Tooltips.External Software Settings.yt-dlp Executable Path')"
            @browse="ytDlp.chooseExecutable('ytDlpPath')"
            @clear="store.dispatch('updateYtDlpPath', '')"
          />
        </div>
        <div class="externalSoftwareToolStatus">
          <p
            v-if="ytDlpInfo === null"
            class="ytDlpStatus"
          >
            {{ t('Settings.External Software Settings.Checking yt-dlp') }}
          </p>
          <p
            v-else-if="!ytDlpInfo.available"
            class="ytDlpStatus ytDlpWarning"
          >
            <FtIcon :icon="['fas', 'circle-exclamation']" />
            {{ ytDlpSource === 'managed'
              ? t('Settings.External Software Settings.Managed Not Downloaded')
              : t('Settings.External Software Settings.System yt-dlp Missing Warning') }}
          </p>
          <p
            v-else-if="isOutdatedYtDlpVersion(ytDlpInfo.version, signedInPlayback)"
            class="ytDlpStatus ytDlpWarning"
          >
            <FtIcon :icon="['fas', 'triangle-exclamation']" />
            {{ ytDlpSource === 'managed'
              ? t('Settings.External Software Settings.Outdated Managed yt-dlp Template', outdatedYtDlpParams)
              : t('Settings.External Software Settings.Outdated System yt-dlp Template', outdatedYtDlpParams) }}
          </p>
          <p
            v-else
            class="ytDlpStatus"
          >
            {{ t('Settings.External Software Settings.Detected Version Template', { version: ytDlpInfo.version }) }}
          </p>
        </div>
        <FtButton
          v-if="!IS_IOS && ytDlpSource === 'managed'"
          class="externalSoftwareToolAction"
          :label="ytDlpBinaryDownloadInProgress
            ? t('Settings.External Software Settings.Downloading yt-dlp')
            : (ytDlpInfo === null
              ? t('Settings.External Software Settings.Checking yt-dlp')
              : ytDlpInfo.available
                ? t('Settings.External Software Settings.Update yt-dlp')
                : t('Settings.External Software Settings.Download yt-dlp'))"
          :icon="['fas', 'download']"
          :disabled="ytDlpBinaryDownloadInProgress || ytDlpInfo === null"
          :text-color="null"
          :background-color="null"
          @click="downloadBinary('yt-dlp')"
        />
      </section>

      <section
        class="externalSoftwareTool"
        aria-labelledby="ffmpeg-settings-heading"
      >
        <h4
          id="ffmpeg-settings-heading"
          class="externalSoftwareToolTitle"
        >
          <FtIcon :icon="['fas', 'file-video']" />
          {{ FFMPEG_TOOL_NAME }}
        </h4>
        <div class="externalSoftwareToolControls">
          <FtSelect
            v-if="!IS_CAPACITOR"
            class="externalSoftwareSelect"
            :placeholder="t('Settings.External Software Settings.FFmpeg Source')"
            :value="ytDlpFfmpegSource"
            setting-key="ytDlpFfmpegSource"
            :select-names="sourceNames"
            :select-values="SOURCE_VALUES"
            :tooltip="t('Tooltips.External Software Settings.FFmpeg Source')"
            @change="updateYtDlpFfmpegSource"
          />
          <FtPathPicker
            v-if="ytDlpFfmpegSource === 'system'"
            class="externalSoftwarePath"
            :label="t('Settings.External Software Settings.FFmpeg Executable Path')"
            placeholder="ffmpeg"
            :value="ytDlpFfmpegPath"
            :tooltip="t('Tooltips.External Software Settings.FFmpeg Executable Path')"
            @browse="ytDlp.chooseExecutable('ytDlpFfmpegPath')"
            @clear="store.dispatch('updateYtDlpFfmpegPath', '')"
          />
        </div>
        <div class="externalSoftwareToolStatus">
          <p
            v-if="ffmpegInfo === null && ffprobeInfo === null"
            class="ytDlpStatus"
          >
            {{ t('Settings.External Software Settings.Checking FFmpeg and FFprobe') }}
          </p>
          <p
            v-else-if="ytDlpFfmpegSource === 'managed' && ffmpegInfo?.available === false && ffprobeInfo?.available === false"
            class="ytDlpStatus ytDlpWarning"
          >
            <FtIcon :icon="['fas', 'circle-exclamation']" />
            {{ t('Settings.External Software Settings.FFmpeg and FFprobe Managed Not Downloaded') }}
          </p>
          <template v-else>
            <p
              v-if="ffmpegInfo === null"
              class="ytDlpStatus"
            >
              {{ t('Settings.External Software Settings.Checking FFmpeg') }}
            </p>
            <p
              v-else-if="!ffmpegInfo.available"
              class="ytDlpStatus ytDlpWarning"
            >
              <FtIcon :icon="['fas', 'circle-exclamation']" />
              {{ ytDlpFfmpegSource === 'managed'
                ? t('Settings.External Software Settings.FFmpeg Managed Not Downloaded')
                : t('Settings.External Software Settings.System FFmpeg Missing Warning') }}
            </p>
            <p
              v-else-if="ffmpegVersionsMatch"
              class="ytDlpStatus"
            >
              {{ t('Settings.External Software Settings.Detected FFmpeg and FFprobe Version Template', { version: ffmpegInfo.version }) }}
            </p>
            <p
              v-else
              class="ytDlpStatus"
            >
              {{ t('Settings.External Software Settings.Detected FFmpeg Version Template', { version: ffmpegInfo.version }) }}
            </p>
            <p
              v-if="!ffmpegVersionsMatch && ffprobeInfo === null"
              class="ytDlpStatus"
            >
              {{ t('Settings.External Software Settings.Checking FFprobe') }}
            </p>
            <p
              v-else-if="!ffmpegVersionsMatch && !ffprobeInfo.available"
              class="ytDlpStatus ytDlpWarning"
            >
              <FtIcon :icon="['fas', 'circle-exclamation']" />
              {{ ytDlpFfmpegSource === 'managed'
                ? t('Settings.External Software Settings.FFprobe Managed Not Downloaded')
                : t('Settings.External Software Settings.System FFprobe Missing Warning') }}
            </p>
            <p
              v-else-if="!ffmpegVersionsMatch"
              class="ytDlpStatus"
            >
              {{ t('Settings.External Software Settings.Detected FFprobe Version Template', { version: ffprobeInfo.version }) }}
            </p>
          </template>
        </div>
        <FtButton
          v-if="!IS_CAPACITOR && ytDlpFfmpegSource === 'managed'"
          class="externalSoftwareToolAction"
          :label="ffmpegBinaryDownloadInProgress
            ? t('Settings.External Software Settings.Downloading FFmpeg and FFprobe')
            : (ffmpegInfo === null
              ? t('Settings.External Software Settings.Checking FFmpeg and FFprobe')
              : ffmpegToolsAvailable
                ? t('Settings.External Software Settings.Update FFmpeg and FFprobe')
                : t('Settings.External Software Settings.Download FFmpeg and FFprobe'))"
          :icon="['fas', 'download']"
          :disabled="ffmpegBinaryDownloadInProgress || ffmpegInfo === null"
          :text-color="null"
          :background-color="null"
          @click="downloadBinary('ffmpeg')"
        />
      </section>
    </div>

    <div
      v-if="!IS_IOS && (ytDlpSource === 'managed' || ytDlpFfmpegSource === 'managed')"
      class="managedSoftwareControls"
    >
      <FtSelect
        class="externalSoftwareSelect"
        :placeholder="t('Settings.External Software Settings.Managed Tool Updates')"
        :value="externalSoftwareUpdateMode"
        setting-key="externalSoftwareUpdateMode"
        :select-names="updateModeNames"
        :select-values="UPDATE_MODE_VALUES"
        :tooltip="t('Tooltips.External Software Settings.Managed Tool Updates')"
        :icon="['fas', 'arrows-rotate']"
        @change="updateExternalSoftwareUpdateMode"
      />
    </div>
    <!-- extra wrapper, as the section adds inline padding to direct div children,
      which would offset the fill inside the track -->
    <div v-if="binaryDownloadProgress !== null">
      <div class="binaryProgressBarTrack">
        <div
          class="binaryProgressBarFill"
          :class="{ indeterminate: binaryDownloadProgress.percent === null }"
          :style="{ '--progress-fraction': (binaryDownloadProgress.percent ?? 100) / 100 }"
        />
      </div>
    </div>
  </FtSettingsSection>
  <FtSettingsSection
    v-if="!IS_IOS"
    :title="t('Settings.External Software Settings.Restricted Playback Authentication')"
    :icon="['fas', 'key']"
  >
    <FtFlexBox v-if="IS_CAPACITOR">
      <FtButton
        :label="t('Settings.External Software Settings.Create YouTube session')"
        :icon="['fas', 'globe']"
        :disabled="creatingSession"
        @click="createYouTubeSession"
      />
    </FtFlexBox>
    <FtFlexBox class="restrictedPlaybackAuthControls settingsFlexStart460px">
      <div class="restrictedPlaybackAuthControl restrictedPlaybackAuthSource">
        <FtSelect
          :placeholder="t('Settings.External Software Settings.Cookie Source')"
          :value="ytDlpPlaybackAuthMode"
          setting-key="ytDlpPlaybackAuthMode"
          :select-names="authenticationModeNames"
          :select-values="AUTHENTICATION_MODE_VALUES"
          :option-icons="[['fas', 'ban'], ['fas', 'file-lines'], ['fas', 'globe']]"
          :icon="['fas', 'cookie']"
          :tooltip="t('Tooltips.External Software Settings.Cookie Source')"
          @change="updateYtDlpPlaybackAuthMode"
        />
      </div>
      <div
        v-if="ytDlpPlaybackAuthMode !== 'none'"
        class="restrictedPlaybackAuthControl restrictedPlaybackAuthDetail"
      >
        <FtPathPicker
          v-if="ytDlpPlaybackAuthMode === 'file'"
          :label="t('Settings.External Software Settings.Cookie File')"
          :icon="['fas', 'file-lines']"
          placeholder="/path/to/cookies.txt"
          :value="ytDlpPlaybackCookiesPath"
          :tooltip="t('Tooltips.External Software Settings.Cookie File')"
          @browse="ytDlp.ytDlpChooseCookies()"
          @clear="store.dispatch('updateYtDlpPlaybackCookiesPath', '')"
        />
        <FtSelect
          v-else
          :placeholder="t('Settings.External Software Settings.Browser for Cookies')"
          :value="ytDlpPlaybackCookiesBrowser"
          setting-key="ytDlpPlaybackCookiesBrowser"
          :select-names="browserNames"
          :select-values="browserValues"
          :disabled="ytDlpInfo === null || !ytDlpInfo.available"
          :tooltip="t('Tooltips.External Software Settings.Browser for Cookies')"
          :icon="['fas', 'globe']"
          @change="updateYtDlpPlaybackCookiesBrowser"
        />
      </div>
    </FtFlexBox>
    <FtFlexBox
      v-if="ytDlpPlaybackAuthMode === 'browser'"
      class="restrictedPlaybackBrowserProfile"
    >
      <FtInput
        :class="{ invalidBrowserProfile: browserProfileInvalid }"
        :label="t('Settings.External Software Settings.Browser Profile')"
        :placeholder="t('Settings.External Software Settings.Browser Profile Placeholder')"
        :show-action-button="true"
        :allow-action-button-when-empty="true"
        :force-action-button-icon-name="['fas', 'folder-open']"
        :action-button-label="t('Form Inputs.Browse')"
        :icon="['fas', 'folder-open']"
        :show-label="true"
        :invalid="browserProfileInvalid"
        :supporting-text="browserProfileInvalid ? t('Settings.External Software Settings.Browser Profile Invalid') : ''"
        :value="ytDlpPlaybackCookiesBrowserProfile"
        setting-key="ytDlpPlaybackCookiesBrowserProfile"
        :tooltip="t('Tooltips.External Software Settings.Browser Profile')"
        @input="updateYtDlpPlaybackCookiesBrowserProfile"
        @click="ytDlp.ytDlpChooseBrowserProfile()"
      />
    </FtFlexBox>
    <FtFlexBox
      v-if="ytDlpPlaybackAuthMode !== 'none'"
      class="restrictedPlaybackCookieUses"
    >
      <FtSelect
        multiple
        :placeholder="t('Settings.External Software Settings.Cookie Uses.Use Cookies For')"
        :empty-label="t('Global.None')"
        :value="ytDlpCookieUses"
        setting-key="ytDlpCookieUses"
        :select-names="cookieUseNames"
        :select-values="YT_DLP_COOKIE_USES"
        :icon="['fas', 'cookie']"
        :tooltip="t('Tooltips.External Software Settings.Use Cookies For')"
        @change="store.dispatch('updateYtDlpCookieUses', $event)"
      />
    </FtFlexBox>
    <p class="restrictedPlaybackAuthHint">
      {{ t('Settings.External Software Settings.Restricted Playback Authentication Hint') }}
      <strong>{{ t('Settings.External Software Settings.Restricted Playback Authentication Warning') }}</strong>
    </p>
  </FtSettingsSection>
</template>

<script setup>
import { ytDlp } from '../../../helpers/ytDlp'
import { managedToolErrorMessage } from '../../../helpers/managedToolErrors'
import { isBrowserProfileName } from '../../../../main/settingWriteGuard'
import { FtIcon } from '@opentubex/icons'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtButton from '../../FtButton/FtButton.vue'
import FtInput from '../../FtInput/FtInput.vue'
import FtPathPicker from '../../FtPathPicker/FtPathPicker.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'

import store from '../../../store/index'

import { showToast } from '../../../helpers/utils'
import { YT_DLP_COOKIE_USES } from '../../../../ytDlpCookieUses'
import { isOutdatedYtDlpVersion, minimumRecommendedYtDlpVersion } from '../../../../ytDlpVersion'
import { hasConfiguredRestrictedPlaybackAuthentication } from '../../../helpers/restricted-playback'

const { t } = useI18n()

const YT_DLP_NAME = 'yt-dlp'
const IS_IOS = process.env.IS_IOS
const FFMPEG_TOOL_NAME = 'FFmpeg / FFprobe'
const SOURCE_VALUES = ['system', 'managed']
const CHANNEL_NAMES = ['Stable', 'Nightly', 'Master']
const CHANNEL_VALUES = ['stable', 'nightly', 'master']
const UPDATE_MODE_VALUES = ['automatic', 'ask', 'manual']
const AUTHENTICATION_MODE_VALUES = process.env.IS_CAPACITOR ? ['none', 'file'] : ['none', 'file', 'browser']

const sourceNames = computed(() => [
  t('Settings.External Software Settings.Sources.System'),
  t('Settings.External Software Settings.Sources.Managed')
])

const updateModeNames = computed(() => [
  t('Settings.External Software Settings.Update Modes.Automatic'),
  t('Settings.External Software Settings.Update Modes.Ask'),
  t('Settings.External Software Settings.Update Modes.Manual')
])

const authenticationModeNames = computed(() => [
  t('Settings.External Software Settings.Cookie Sources.None'),
  t('Settings.External Software Settings.Cookie Sources.File'),
  ...(!IS_CAPACITOR ? [t('Settings.External Software Settings.Cookie Sources.Browser')] : [])
])

/** @type {import('vue').ComputedRef<'system' | 'managed'>} */
const IS_CAPACITOR = !!process.env.IS_CAPACITOR
const ytDlpSource = computed(() => IS_CAPACITOR ? 'managed' : store.getters.getYtDlpSource)

/** @type {import('vue').ComputedRef<'stable' | 'nightly' | 'master'>} */
const ytDlpChannel = computed(() => store.getters.getYtDlpChannel)

/** @type {import('vue').ComputedRef<string>} */
const ytDlpPath = computed(() => store.getters.getYtDlpPath)

/** @type {import('vue').ComputedRef<'none' | 'file' | 'browser'>} */
const ytDlpPlaybackAuthMode = computed(() => IS_CAPACITOR && store.getters.getYtDlpPlaybackAuthMode === 'browser' ? 'none' : store.getters.getYtDlpPlaybackAuthMode)

/** @type {import('vue').ComputedRef<string>} */
const ytDlpPlaybackCookiesPath = computed(() => store.getters.getYtDlpPlaybackCookiesPath)

/** @type {import('vue').ComputedRef<string>} */
const ytDlpPlaybackCookiesBrowser = computed(() => store.getters.getYtDlpPlaybackCookiesBrowser)

/** @type {import('vue').ComputedRef<string>} */
const ytDlpPlaybackCookiesBrowserProfile = computed(() => store.getters.getYtDlpPlaybackCookiesBrowserProfile)

/** @type {import('vue').ComputedRef<string[]>} */
const ytDlpCookieUses = computed(() => store.getters.getYtDlpCookieUses)
const cookieUseNames = computed(() => [
  t('Settings.External Software Settings.Cookie Uses.Playback'),
  t('Settings.External Software Settings.Cookie Uses.Downloads'),
  t('Settings.External Software Settings.Cookie Uses.Subtitles'),
])
const creatingSession = ref(false)

/** @type {import('vue').ComputedRef<'system' | 'managed'>} */
const ytDlpFfmpegSource = computed(() => IS_CAPACITOR ? 'managed' : store.getters.getYtDlpFfmpegSource)

/** @type {import('vue').ComputedRef<string>} */
const ytDlpFfmpegPath = computed(() => store.getters.getYtDlpFfmpegPath)

/** @type {import('vue').ComputedRef<'automatic' | 'ask' | 'manual'>} */
const externalSoftwareUpdateMode = computed(() => store.getters.getExternalSoftwareUpdateMode)

/** @typedef {import('../../../../main/ytDlp').YtDlpBinaryInfo} BinaryInfo */
/** @typedef {import('../../../../main/ytDlp').YtDlpInfo} YtDlpInfo */

/** @type {import('vue').Ref<{
 *   ytDlp: {
 *     managed: YtDlpInfo | null,
 *     system: { path: string, info: YtDlpInfo } | null
 *   },
 *   ffmpeg: {
 *     managed: BinaryInfo | null,
 *     system: { path: string, info: BinaryInfo } | null
 *   },
 *   ffprobe: {
 *     managed: BinaryInfo | null,
 *     system: { path: string, info: BinaryInfo } | null
 *   }
 * }>}
 */
const binariesInfoCache = ref({
  ytDlp: { managed: null, system: null },
  ffmpeg: { managed: null, system: null },
  ffprobe: { managed: null, system: null }
})

/** @type {import('vue').ComputedRef<YtDlpInfo | null>} */
const ytDlpInfo = computed(() => ytDlpSource.value === 'managed'
  ? binariesInfoCache.value.ytDlp.managed
  : binariesInfoCache.value.ytDlp.system?.path === ytDlpPath.value
    ? binariesInfoCache.value.ytDlp.system.info
    : null)

// Signed-in playback needs a newer yt-dlp
const signedInPlayback = computed(() => hasConfiguredRestrictedPlaybackAuthentication(store.getters))
const outdatedYtDlpParams = computed(() => ({
  version: ytDlpInfo.value?.version,
  minimum: minimumRecommendedYtDlpVersion(signedInPlayback.value)
}))

const supportedBrowsers = computed(() => ytDlpInfo.value?.supportedBrowsers ?? [])
const browserValues = computed(() => {
  const values = ['', ...supportedBrowsers.value]

  if (ytDlpPlaybackCookiesBrowser.value !== '' && !values.includes(ytDlpPlaybackCookiesBrowser.value)) {
    values.push(ytDlpPlaybackCookiesBrowser.value)
  }

  return values
})
const browserNames = computed(() => browserValues.value.map(browser => browser === ''
  ? t('Settings.External Software Settings.Select Browser')
  : browser.charAt(0).toUpperCase() + browser.slice(1)))

/** @type {import('vue').ComputedRef<BinaryInfo | null>} */
const ffmpegInfo = computed(() => ytDlpFfmpegSource.value === 'managed'
  ? binariesInfoCache.value.ffmpeg.managed
  : binariesInfoCache.value.ffmpeg.system?.path === ytDlpFfmpegPath.value
    ? binariesInfoCache.value.ffmpeg.system.info
    : null)

/** @type {import('vue').ComputedRef<BinaryInfo | null>} */
const ffprobeInfo = computed(() => ytDlpFfmpegSource.value === 'managed'
  ? binariesInfoCache.value.ffprobe.managed
  : binariesInfoCache.value.ffprobe.system?.path === ytDlpFfmpegPath.value
    ? binariesInfoCache.value.ffprobe.system.info
    : null)

const ffmpegToolsAvailable = computed(() => ffmpegInfo.value?.available === true && ffprobeInfo.value?.available === true)
const ffmpegVersionsMatch = computed(() => ffmpegToolsAvailable.value && ffmpegInfo.value.version === ffprobeInfo.value.version)

const ytDlpBinaryDownloadInProgress = ref(false)
const ffmpegBinaryDownloadInProgress = ref(false)

/** @type {import('vue').Ref<{ binary: 'yt-dlp' | 'ffmpeg', percent: number | null, inProgress: boolean } | null>} */
const binaryDownloadProgress = ref(null)
const activeBinaryDownloads = new Set()
const binaryDownloadPercentages = new Map()

let systemInfoRequestId = 0
let managedInfoRequestId = 0
let refreshTimeout = null

/**
 * A failed check has to be reported as "not available" rather than left pending,
 * otherwise the status stays at "Checking…" and the download buttons stay disabled.
 * @param {Parameters<typeof ytDlp.ytDlpGetInfo>[0]} options
 */
async function getBinariesInfo(options) {
  try {
    return await ytDlp.ytDlpGetInfo(options)
  } catch (error) {
    console.error('Checking the yt-dlp, FFmpeg, and FFprobe binaries failed', error)

    /** @type {import('../../../../main/ytDlp').YtDlpBinaryInfo} */
    const unavailable = { source: options.ytDlpSource, available: false, version: null }

    const unavailableFfmpegTool = { ...unavailable, source: options.ffmpegSource }
    return {
      ytDlp: { ...unavailable, supportedBrowsers: [] },
      ffmpeg: unavailableFfmpegTool,
      ffprobe: unavailableFfmpegTool
    }
  }
}

async function refreshSystemBinariesInfo() {
  const requestId = ++systemInfoRequestId
  const ytDlpSystemPath = ytDlpPath.value
  const ffmpegSystemPath = ytDlpFfmpegPath.value

  // The main process probes the saved paths that these values mirror.
  const info = await getBinariesInfo({ ytDlpSource: 'system', ffmpegSource: 'system' })

  if (requestId === systemInfoRequestId && info !== null) {
    binariesInfoCache.value.ytDlp.system = { path: ytDlpSystemPath, info: info.ytDlp }
    binariesInfoCache.value.ffmpeg.system = { path: ffmpegSystemPath, info: info.ffmpeg }
    binariesInfoCache.value.ffprobe.system = { path: ffmpegSystemPath, info: info.ffprobe }
  }
}

async function refreshManagedBinariesInfo() {
  const requestId = ++managedInfoRequestId

  // Stale "not downloaded" must not stick around while we re-probe after a
  // download — null means the UI shows "Checking…".
  if (binariesInfoCache.value.ytDlp.managed?.available === false) {
    binariesInfoCache.value.ytDlp.managed = null
  }
  if (binariesInfoCache.value.ffmpeg.managed?.available === false) {
    binariesInfoCache.value.ffmpeg.managed = null
  }
  if (binariesInfoCache.value.ffprobe.managed?.available === false) {
    binariesInfoCache.value.ffprobe.managed = null
  }

  const info = await getBinariesInfo({ ytDlpSource: 'managed', ffmpegSource: 'managed' })

  if (requestId === managedInfoRequestId && info !== null) {
    binariesInfoCache.value.ytDlp.managed = info.ytDlp
    binariesInfoCache.value.ffmpeg.managed = info.ffmpeg
    binariesInfoCache.value.ffprobe.managed = info.ffprobe
  }
}

async function refreshBinariesInfo() {
  await Promise.all([refreshSystemBinariesInfo(), refreshManagedBinariesInfo()])
}

/**
 * Keeps the combined progress for concurrent downloads monotonic.
 * @param {{ binary: 'yt-dlp' | 'ffmpeg', percent: number | null, inProgress: boolean }} progress
 */
function updateBinaryDownloadProgress(progress) {
  if (progress.percent !== null) {
    const previousBinaryPercentage = binaryDownloadPercentages.get(progress.binary) ?? 0
    binaryDownloadPercentages.set(progress.binary, Math.max(previousBinaryPercentage, progress.percent))
  } else if (!binaryDownloadPercentages.has(progress.binary)) {
    // the download reported no percentage, because its total size is unknown
    binaryDownloadPercentages.set(progress.binary, null)
  }

  const percentages = [...binaryDownloadPercentages.values()]
  const knownPercentages = percentages.filter(percent => percent !== null)

  // Without a single known percentage there is nothing to fill the bar with,
  // so it falls back to showing that something is happening at all
  if (knownPercentages.length === 0) {
    binaryDownloadProgress.value = { ...progress, percent: null }
    return
  }

  const combinedPercentage = knownPercentages.reduce((sum, percent) => sum + percent, 0) / percentages.length
  const displayedPercentage = binaryDownloadProgress.value?.percent ?? 0
  binaryDownloadProgress.value = {
    ...progress,
    percent: Math.max(displayedPercentage, combinedPercentage)
  }
}

onMounted(() => {
  refreshBinariesInfo()

  ytDlp.setYtDlpBinaryDownloadProgressListener((progress) => {
    const inProgress = progress.binary === 'yt-dlp'
      ? ytDlpBinaryDownloadInProgress
      : ffmpegBinaryDownloadInProgress
    inProgress.value = progress.inProgress

    if (progress.inProgress) {
      activeBinaryDownloads.add(progress.binary)
      updateBinaryDownloadProgress(progress)
    } else {
      if (activeBinaryDownloads.has(progress.binary)) {
        updateBinaryDownloadProgress(progress)
      }
      activeBinaryDownloads.delete(progress.binary)
      if (activeBinaryDownloads.size === 0) {
        binaryDownloadProgress.value = null
        binaryDownloadPercentages.clear()
      }
      refreshManagedBinariesInfo()
    }
  })
})

onBeforeUnmount(() => {
  clearTimeout(refreshTimeout)
  systemInfoRequestId++
  managedInfoRequestId++
  activeBinaryDownloads.clear()
  binaryDownloadPercentages.clear()
  ytDlp.setYtDlpBinaryDownloadProgressListener(null)
})

// Re-check path-dependent system binaries after edits. Source switches use
// the already cached status for that source and therefore do not flicker.
watch([ytDlpPath, ytDlpFfmpegPath], () => {
  clearTimeout(refreshTimeout)
  systemInfoRequestId++
  refreshTimeout = setTimeout(refreshSystemBinariesInfo, 500)
})

/**
 * @param {'system' | 'managed'} value
 */
function updateYtDlpSource(value) {
  store.dispatch('updateYtDlpSource', value)
}

/**
 * @param {'stable' | 'nightly' | 'master'} value
 */
function updateYtDlpChannel(value) {
  store.dispatch('updateYtDlpChannel', value)
}

/**
 * @param {'none' | 'file' | 'browser'} value
 */
function updateYtDlpPlaybackAuthMode(value) {
  store.dispatch('updateYtDlpPlaybackAuthMode', value)
}

/**
 * @param {string} value
 */
function updateYtDlpPlaybackCookiesBrowser(value) {
  store.dispatch('updateYtDlpPlaybackCookiesBrowser', value)
}

const browserProfileInvalid = ref(false)
watch(ytDlpPlaybackCookiesBrowserProfile, () => { browserProfileInvalid.value = false })

/**
 * Paths come only from the folder picker, which saves them in the main process.
 * @param {string} value
 */
function updateYtDlpPlaybackCookiesBrowserProfile(value) {
  browserProfileInvalid.value = !isBrowserProfileName(value)
  if (!browserProfileInvalid.value) store.dispatch('updateYtDlpPlaybackCookiesBrowserProfile', value)
}

/**
 * @param {'system' | 'managed'} value
 */
function updateYtDlpFfmpegSource(value) {
  store.dispatch('updateYtDlpFfmpegSource', value)
}

/**
 * @param {'automatic' | 'ask' | 'manual'} value
 */
function updateExternalSoftwareUpdateMode(value) {
  store.dispatch('updateExternalSoftwareUpdateMode', value)
}

/**
 * @param {'yt-dlp' | 'ffmpeg'} binary
 * @param {{ error?: string, errorCode?: string } | null | undefined} result
 */
function showDownloadErrorToast(binary, result) {
  const error = managedToolErrorMessage(result, t)
  showToast({
    message: binary === 'yt-dlp'
      ? t('Settings.External Software Settings.yt-dlp Download Error Template', { error })
      : t('Settings.External Software Settings.FFmpeg and FFprobe Download Error Template', { error }),
    icon: ['fas', 'circle-exclamation'],
  })
}

/**
 * @param {'yt-dlp' | 'ffmpeg'} binary
 */
async function downloadBinary(binary) {
  const inProgress = binary === 'yt-dlp' ? ytDlpBinaryDownloadInProgress : ffmpegBinaryDownloadInProgress
  inProgress.value = true

  try {
    const result = await ytDlp.ytDlpDownloadBinary(binary)

    if (result != null && 'version' in result) {
      const key = binary === 'yt-dlp' ? 'ytDlp' : 'ffmpeg'
      binariesInfoCache.value[key].managed = { source: 'managed', available: true, version: result.version }

      if (result.updated) {
        showToast({
          message: binary === 'yt-dlp'
            ? t('Settings.External Software Settings.yt-dlp Downloaded Template', { version: result.version })
            : t('Settings.External Software Settings.FFmpeg and FFprobe Downloaded Template', { version: result.version }),
          icon: ['fas', 'download'],
        })
      } else {
        const tool = binary === 'yt-dlp' ? 'yt-dlp' : 'FFmpeg and FFprobe'
        showToast({
          message: t('Settings.External Software Settings.Managed Tool Already Current Template', {
            tool,
            version: result.version
          }),
          icon: ['fas', 'check'],
        })
      }
    } else {
      showDownloadErrorToast(binary, result)
    }
  } catch (error) {
    // without this the button would just go back to its previous label,
    // leaving the failure unexplained
    showDownloadErrorToast(binary, { error: error.message })
  } finally {
    if (activeBinaryDownloads.size === 0) {
      binaryDownloadProgress.value = null
      binaryDownloadPercentages.clear()
    }
    try {
      await refreshManagedBinariesInfo()
    } finally {
      inProgress.value = false
    }
  }
}

async function createYouTubeSession() {
  creatingSession.value = true
  try {
    const path = await ytDlp.ytDlpCreateSession({
      saveLabel: t('User Playlists.AddVideoPrompt.Save'),
      hint: t('Settings.External Software Settings.YouTube session hint'),
      errorLabel: t('Settings.External Software Settings.YouTube session failed')
    })
    if (path) {
      await store.dispatch('updateYtDlpPlaybackCookiesPath', path)
      await store.dispatch('updateYtDlpPlaybackAuthMode', 'file')
      if (!ytDlpCookieUses.value.includes('downloads')) {
        await store.dispatch('updateYtDlpCookieUses', YT_DLP_COOKIE_USES.filter(use =>
          use === 'downloads' || ytDlpCookieUses.value.includes(use)))
      }
    }
  } catch {
    showToast({ message: t('Settings.External Software Settings.YouTube session failed'), icon: ['fas', 'circle-exclamation'] })
  } finally {
    creatingSession.value = false
  }
}
</script>

<style scoped>
.externalSoftwareTools {
  --external-software-select-gutter: 70px;

  align-items: stretch;
  display: grid;
  gap: 18px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  padding-block: 8px;
  padding-inline: max(20px, calc((100% - 820px) / 2));
}

.externalSoftwareTool {
  border-radius: var(--shape-corner-large);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
  padding-block: 0;
  padding-inline: 18px;
}

.externalSoftwareToolTitle {
  align-items: center;
  display: flex;
  font-size: 18px;
  gap: 8px;
  margin-block: 0 6px;
  margin-inline: 0;
}

.externalSoftwareToolTitle :deep(.ft-icon) {
  color: var(--accent-color);
}

.externalSoftwareToolControls {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
}

.externalSoftwareSelect {
  inline-size: calc(100% - var(--external-software-select-gutter) + var(--select-indicator-space));
  max-inline-size: calc(340px + var(--select-indicator-space));
}

.externalSoftwarePath {
  inline-size: calc(100% - var(--external-software-select-gutter));
  margin-block-start: 24px;
  min-inline-size: 0;
  max-inline-size: 340px;
}

.externalSoftwareToolStatus {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-block: 20px var(--settings-control-margin);
  text-align: center;
}

.externalSoftwareToolAction {
  align-self: center;
  margin-block: auto 5px;
}

.managedSoftwareControls {
  display: flex;
  justify-content: center;
  margin-block-end: 12px;
}

.managedSoftwareControls .externalSoftwareSelect {
  inline-size: calc(250px + var(--select-indicator-space));
  margin-inline-start: var(--select-indicator-space);
}

.managedSoftwareControls .externalSoftwareSelect:has(.changedSettingIndicator),
.settingsContent.highlightChangedSettings .managedSoftwareControls .externalSoftwareSelect {
  /* Center the field while accounting for the marker's 3px border and 9px padding. */
  margin-inline-start: calc(var(--select-indicator-space) - 12px);
}

.restrictedPlaybackAuthControls {
  align-items: flex-end;
  column-gap: 12px;
  justify-content: center;
  margin-block-end: 16px;
}

.restrictedPlaybackAuthControl {
  box-sizing: border-box;
  flex: 0 1 410px;
  max-inline-size: 100%;
}

.restrictedPlaybackAuthDetail {
  display: flex;
  justify-content: flex-end;
}

.restrictedPlaybackAuthControl > :deep(.ft-input-component) {
  box-sizing: border-box;
  inline-size: 340px;
  min-inline-size: 0;
  max-inline-size: calc(100% - 70px);
  margin-inline-end: 70px;
}

.restrictedPlaybackAuthControl > :deep(.select) {
  box-sizing: border-box;
  inline-size: calc(340px + var(--select-indicator-space));
  min-inline-size: 0;
  max-inline-size: calc(100% - 70px + var(--select-indicator-space));
  margin-inline-end: calc(70px - var(--select-indicator-space));
}

.restrictedPlaybackBrowserProfile,
.restrictedPlaybackCookieUses {
  margin-block-start: 14px;
}

.restrictedPlaybackCookieUses > :deep(.select) {
  box-sizing: border-box;
  inline-size: calc(340px + var(--select-indicator-space));
  min-inline-size: 0;
  max-inline-size: calc(100% - 70px + var(--select-indicator-space));
  margin-inline-end: calc(70px - var(--select-indicator-space));
}

.invalidBrowserProfile {
  --primary-color: var(--red-500);
  --secondary-text-color: var(--red-500);
}

.restrictedPlaybackBrowserProfile > :deep(.ft-input-component) {
  box-sizing: border-box;
  inline-size: 340px;
  min-inline-size: 0;
  max-inline-size: calc(100% - 70px);
}

.restrictedPlaybackBrowserProfile > :deep(.ft-input-component:only-child:has(.inputIndicators > *)) {
  margin-inline: 0 70px;
  min-inline-size: 0;
  max-inline-size: calc(100% - 70px);
}

@container settings-content (inline-size <= 860px) {
  .restrictedPlaybackAuthControl {
    flex-basis: 340px;
  }

  .restrictedPlaybackAuthDetail {
    justify-content: flex-start;
  }
}

.restrictedPlaybackAuthHint {
  margin-block: 16px 8px;
  margin-inline: auto;
  max-inline-size: 680px;
  padding-inline: 14px;
  text-align: center;
}

.ytDlpStatus {
  margin-block: 0;
}

.ytDlpWarning {
  color: var(--error-text-color);
  font-weight: bold;
  inline-size: 100%;
  padding-block: 8px;
  text-align: center;
}

.binaryProgressBarTrack {
  background-color: #9e9e9e;
  block-size: 8px;
  border-radius: var(--shape-corner-extra-small);
  margin-block: 10px;
  margin-inline: auto;
  max-inline-size: 500px;
  overflow: hidden;
}

/* The fill spans the track and clip-path cuts it to the progress, which runs
   on the compositor instead of laying out the settings page on every frame. */
.binaryProgressBarFill {
  background-color: var(--accent-color);
  block-size: 100%;
  border-radius: var(--shape-corner-extra-small);
  clip-path: inset(0 calc((1 - var(--progress-fraction)) * 100%) 0 0 round var(--shape-corner-extra-small));
  transition: clip-path var(--motion-slow-effects);
}

.binaryProgressBarFill:dir(rtl) {
  clip-path: inset(0 0 0 calc((1 - var(--progress-fraction)) * 100%) round var(--shape-corner-extra-small));
}

.binaryProgressBarFill.indeterminate {
  animation: binary-progress-indeterminate 1.5s ease-in-out infinite;
}

@keyframes binary-progress-indeterminate {
  0% {
    opacity: 1;
  }

  50% {
    opacity: 0.4;
  }

  100% {
    opacity: 1;
  }
}

@container settings-content (inline-size <= 800px) {
  .externalSoftwareTools {
    grid-template-columns: minmax(0, 1fr);
    padding-inline: max(20px, calc((100% - 480px) / 2));
  }
}

@container settings-content (inline-size <= 460px) {
  .externalSoftwareTool {
    padding-inline: 14px;
  }

  .managedSoftwareControls .externalSoftwareSelect {
    inline-size: min(calc(250px + var(--select-indicator-space)), calc(100% - var(--select-indicator-space)));
  }
}
</style>
