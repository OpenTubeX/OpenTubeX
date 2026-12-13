<template>
  <FtSettingsSection
    :title="t('Settings.Categories.Alternative providers')"
    :icon="['fas', 'server']"
  >
    <div class="settingsRows">
      <FtSettingsRow
        :title="t('Settings.General Settings.Preferred API Backend.Preferred API Backend')"
        :tooltip="t('Tooltips.General Settings.Preferred API Backend')"
        :icon="['fas', 'server']"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.General Settings.Preferred API Backend.Preferred API Backend')"
          :value="backendPreference"
          setting-key="backendPreference"
          :select-names="backendNames"
          :select-values="BACKEND_VALUES"
          @change="updateBackendPreference"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="SUPPORTS_LOCAL_API"
        :title="t('Settings.General Settings.Fallback to Non-Preferred Backend on Failure')"
        :tooltip="t('Tooltips.General Settings.Fallback to Non-Preferred Backend on Failure')"
        :icon="['fas', 'right-left']"
      >
        <FtToggleSwitch
          :label="t('Settings.General Settings.Fallback to Non-Preferred Backend on Failure')"
          hide-label
          :default-value="backendFallback"
          setting-key="backendFallback"
          @change="updateBackendFallback"
        />
      </FtSettingsRow>
      <template v-if="supportsYtDlp">
        <FtSettingsRow
          :title="t('Settings.General Settings.Stream Extraction Method.Stream Extraction Method')"
          :tooltip="t('Tooltips.General Settings.Stream Extraction Method')"
          :icon="['fas', 'circle-play']"
          performance-impact-key="videoPlaybackEngine"
        >
          <FtSelect
            hide-label
            :placeholder="t('Settings.General Settings.Stream Extraction Method.Stream Extraction Method')"
            :value="videoPlaybackEngine"
            setting-key="videoPlaybackEngine"
            :select-names="playbackEngineNames"
            :select-values="PLAYBACK_ENGINE_VALUES"
            @change="updateVideoPlaybackEngine"
          />
        </FtSettingsRow>
        <FtSettingsRow
          :title="t('Settings.General Settings.Automatically switch stream extraction methods')"
          :description="t('Tooltips.General Settings.Automatically switch stream extraction methods')"
          :icon="['fas', 'arrows-rotate']"
        >
          <FtToggleSwitch
            :label="t('Settings.General Settings.Automatically switch stream extraction methods')"
            hide-label
            :default-value="store.getters.getPlaybackEngineFallback"
            setting-key="playbackEngineFallback"
            @change="store.dispatch('updatePlaybackEngineFallback', $event)"
          />
        </FtSettingsRow>
      </template>
      <template v-if="SUPPORTS_LOCAL_API">
        <FtSettingsRow
          :title="t('Settings.General Settings.Built-in Streams.Built-in Streams')"
          :tooltip="t('Tooltips.General Settings.Built-in Streams')"
          :icon="['fas', 'film']"
        >
          <FtSelect
            hide-label
            :placeholder="t('Settings.General Settings.Built-in Streams.Built-in Streams')"
            :value="store.getters.getBuiltInStreams"
            setting-key="builtInStreams"
            :select-names="builtInStreamsNames"
            :select-values="BUILT_IN_STREAMS_VALUES"
            @change="store.dispatch('updateBuiltInStreams', $event)"
          />
        </FtSettingsRow>
        <FtSettingsRow
          :title="t('Settings.General Settings.Always Use Backup Media Server')"
          :tooltip="t('Tooltips.General Settings.Always Use Backup Media Server')"
          :icon="['fas', 'network-wired']"
        >
          <FtToggleSwitch
            :label="t('Settings.General Settings.Always Use Backup Media Server')"
            hide-label
            :default-value="store.getters.getAlwaysUseBackupMediaServer"
            setting-key="alwaysUseBackupMediaServer"
            @change="store.dispatch('updateAlwaysUseBackupMediaServer', $event)"
          />
        </FtSettingsRow>
      </template>
      <FtSettingsRow
        :title="t('Settings.General Settings.Preferred Video Codec')"
        :tooltip="t('Tooltips.General Settings.Preferred Video Codec')"
        :icon="['fas', 'file-video']"
        performance-impact-key="preferredVideoCodec"
      >
        <FtSelect
          hide-label
          :placeholder="t('Settings.General Settings.Preferred Video Codec')"
          :value="store.getters.getPreferredVideoCodec"
          setting-key="preferredVideoCodec"
          :select-names="[t('Settings.Player Settings.Default Quality.Auto'), 'AV1', 'VP9', 'H.264']"
          :select-values="['auto', 'av1', 'vp9', 'h264']"
          @change="store.dispatch('updatePreferredVideoCodec', $event)"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="!showProxyVideosAsDisabled"
        :title="t('Settings.Player Settings.Proxy Videos Through Invidious')"
        :description="t('Tooltips.Player Settings.Proxy Videos Through Invidious')"
        :icon="['fas', 'shield-halved']"
      >
        <FtToggleSwitch
          :label="t('Settings.Player Settings.Proxy Videos Through Invidious')"
          hide-label
          :default-value="showProxyVideosAsDisabled ? false : proxyVideos"
          setting-key="proxyVideos"
          @change="updateProxyVideos"
        />
      </FtSettingsRow>
      <FtSettingsRow
        v-if="backendPreference === 'yattee'"
        :title="t('Settings.General Settings.Yattee Server.Proxy Videos')"
        :tooltip="t('Tooltips.General Settings.Proxy Videos Through Yattee Server')"
        :icon="['fas', 'shield-halved']"
      >
        <FtToggleSwitch
          :label="t('Settings.General Settings.Yattee Server.Proxy Videos')"
          hide-label
          :default-value="yatteeProxyVideos"
          setting-key="yatteeProxyVideos"
          @change="updateYatteeProxyVideos"
        />
      </FtSettingsRow>
    </div>
    <p
      v-if="SHOW_LOCAL_API_EXTENSION_HINT"
      class="center"
    >
      {{ t('Settings.General Settings.Preferred API Backend.Local API Extension Required') }}
      <a href="https://github.com/OpenTubeX/OpenTubeX/tree/development/browser-extension#install">
        {{ t('Settings.General Settings.Preferred API Backend.Install Local API Extension') }}
      </a>
    </p>
    <!-- Servers with their own Invidious server always use it -->
    <div v-if="!SELF_HOSTED_INVIDIOUS && usesInvidiousInstance(backendPreference, backendFallback)">
      <FtFlexBox class="settingsFlexStart460px">
        <FtInput
          :icon="['fas', 'link']"
          :label="t('Settings.General Settings.Current Invidious Instance')"
          placeholder="https://your-instance.example"
          :show-action-button="false"
          :show-label="true"
          :value="invidiousInstanceInput"
          setting-key="defaultInvidiousInstance"
          :data-list="invidiousInstancesList"
          :tooltip="t('Tooltips.General Settings.Invidious Instance')"
          @input="handleInvidiousInstanceInput"
          @blur="handleInvidiousInstanceBlur"
        />
      </FtFlexBox>
      <FtFlexBox>
        <FtInput
          :icon="['fas', 'circle-user']"
          :label="t('Settings.General Settings.Invidious Instance Username')"
          :placeholder="t('Form Inputs.Enter Username Hint')"
          :show-action-button="false"
          :show-label="true"
          :value="invidiousUsername"
          setting-key="invidiousInstanceCredentials"
          :tooltip="t('Tooltips.General Settings.Invidious Instance Credentials')"
          @input="handleInvidiousUsernameInput"
        />
        <FtInput
          :icon="['fas', 'lock']"
          :label="t('Settings.General Settings.Invidious Instance Password')"
          :placeholder="t('Form Inputs.Enter Password Hint')"
          :show-action-button="false"
          :show-label="true"
          :value="invidiousPassword"
          input-type="password"
          @input="handleInvidiousPasswordInput"
        />
      </FtFlexBox>
      <FtFlexBox>
        <div>
          <a
            href="https://api.invidious.io"
          >
            {{ t('Settings.General Settings.View all Invidious instance information') }}
          </a>
        </div>
      </FtFlexBox>
      <p
        v-if="defaultInvidiousInstance !== ''"
        class="center"
      >
        {{ t('Settings.General Settings.The currently set default instance is {instance}', { instance: defaultInvidiousInstance }) }}
      </p>
      <template v-else>
        <p class="center">
          {{ t('Settings.General Settings.No default instance has been set') }}
        </p>
        <p class="center">
          {{ t('Settings.General Settings.Current instance will be randomized on startup') }}
        </p>
      </template>
      <FtFlexBox>
        <FtButton
          :label="t('Settings.General Settings.Set Current Instance as Default')"
          :icon="['fas', 'thumbtack']"
          @click="handleSetDefaultInstanceClick"
        />
        <FtButton
          :label="t('Settings.General Settings.Clear Default Instance')"
          :icon="['fas', 'thumbtack-slash']"
          @click="handleClearDefaultInstanceClick"
        />
      </FtFlexBox>
    </div>
    <div v-if="backendPreference === 'yattee'">
      <FtFlexBox class="settingsFlexStart460px">
        <FtInput
          :icon="['fas', 'link']"
          :label="t('Settings.General Settings.Yattee Server.Server URL')"
          placeholder="https://yattee.example"
          :show-action-button="false"
          :show-label="true"
          :value="yatteeServerUrl"
          setting-key="yatteeServerUrl"
          :tooltip="t('Tooltips.General Settings.Yattee Server')"
          @input="handleYatteeServerUrlInput"
          @keydown.enter="testYatteeConnection"
        />
      </FtFlexBox>
      <FtFlexBox>
        <FtInput
          :icon="['fas', 'circle-user']"
          :label="t('Settings.General Settings.Yattee Server.Username')"
          :placeholder="t('Form Inputs.Enter Username Hint')"
          :show-action-button="false"
          :show-label="true"
          :value="yatteeUsername"
          setting-key="yatteeUsername"
          @input="handleYatteeUsernameInput"
          @keydown.enter="testYatteeConnection"
        />
        <FtInput
          :icon="['fas', 'lock']"
          :label="t('Settings.General Settings.Yattee Server.Password')"
          :placeholder="t('Form Inputs.Enter Password Hint')"
          :show-action-button="false"
          :show-label="true"
          :value="yatteePassword"
          input-type="password"
          setting-key="yatteePassword"
          @input="handleYatteePasswordInput"
          @keydown.enter="testYatteeConnection"
        />
      </FtFlexBox>
      <FtFlexBox>
        <FtButton
          :label="t('Settings.General Settings.Yattee Server.Test Connection')"
          :icon="['fas', 'flask']"
          :disabled="yatteeConnectionTesting"
          @click="testYatteeConnection"
        />
      </FtFlexBox>
      <p
        v-if="yatteeConnectionStatus !== ''"
        class="center"
        role="status"
      >
        {{ yatteeConnectionStatus }}
      </p>
    </div>
  </FtSettingsSection>
</template>

<script setup>
import { supportsYtDlp } from '../../../helpers/ytDlpCapabilities'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtSelect from '../../FtSelect/FtSelect.vue'
import FtInput from '../../FtInput/FtInput.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtButton from '../../FtButton/FtButton.vue'

import store from '../../../store/index'

import { debounce, randomArrayItem, showToast } from '../../../helpers/utils'
import { getInvidiousInstanceCredentials, normalizeYatteeServerUrl, splitInvidiousInstanceCredentials, usesInvidiousInstance } from '../../../../apiBackends'
import { checkYatteeServer, createYatteeAuthorization } from '../../../helpers/api/yattee'
import { capacitorHttpFetch } from '../../../helpers/api/capacitor-http'

const IS_IOS = !!process.env.IS_IOS
const IS_CAPACITOR = !!process.env.IS_CAPACITOR
const SUPPORTS_LOCAL_API = !!process.env.SUPPORTS_LOCAL_API
const SELF_HOSTED_INVIDIOUS = !!process.env.SELF_HOSTED_INVIDIOUS
// The web app only gets the local API from its browser extension
const SHOW_LOCAL_API_EXTENSION_HINT = !process.env.IS_ELECTRON && !IS_CAPACITOR && !SUPPORTS_LOCAL_API
const PLAYBACK_ENGINE_VALUES = ['built-in', 'yt-dlp']
const BUILT_IN_STREAMS_VALUES = ['auto', 'sabr']

const { t } = useI18n()

const playbackEngineNames = computed(() => [
  t('Settings.General Settings.Stream Extraction Method.Built-in'),
  t('Settings.General Settings.Stream Extraction Method.yt-dlp')
])

const builtInStreamsNames = computed(() => [
  t('Settings.General Settings.Built-in Streams.Automatic'),
  t('Settings.General Settings.Built-in Streams.SABR Only')
])

/** @type {import('vue').ComputedRef<'yt-dlp' | 'built-in'>} */
const videoPlaybackEngine = computed(() => store.getters.getVideoPlaybackEngine)

/**
 * @param {'yt-dlp' | 'built-in'} value
 */
function updateVideoPlaybackEngine(value) {
  store.dispatch('updateVideoPlaybackEngine', value)
}

/** @type {import('vue').ComputedRef<boolean>} */
const backendFallback = computed(() => store.getters.getBackendFallback)

/**
 * @param {boolean} value
 */
function updateBackendFallback(value) {
  store.dispatch('updateBackendFallback', value)
}

/** @type {import('vue').ComputedRef<boolean>} */
const proxyVideos = computed(() => store.getters.getProxyVideos)

/**
 * @param {boolean} value
 */
function updateProxyVideos(value) {
  store.dispatch('updateProxyVideos', value)
}

const BACKEND_VALUES = process.env.SUPPORTS_LOCAL_API
  ? ['invidious', 'yattee', 'local']
  : ['invidious', 'yattee']

const backendNames = computed(() => {
  const names = [
    t('Settings.General Settings.Preferred API Backend.Invidious API'),
    t('Settings.General Settings.Preferred API Backend.Yattee Server')
  ]

  if (process.env.SUPPORTS_LOCAL_API) {
    names.push(t('Settings.General Settings.Preferred API Backend.Local API'))
  }

  return names
})

/** @type {import('vue').ComputedRef<'local' | 'invidious' | 'yattee'>} */
const backendPreference = computed(() => store.getters.getBackendPreference)

const showProxyVideosAsDisabled = computed(() => {
  return !usesInvidiousInstance(backendPreference.value, backendFallback.value)
})

/**
 * @param {'local' | 'invidious' | 'yattee'} value
 */
function updateBackendPreference(value) {
  store.dispatch('updateBackendPreference', value)
}

// The connection test uses what was typed, even if the settings haven't been saved yet
const yatteeServerUrl = ref(store.getters.getYatteeServerUrl)
const yatteeUsername = ref(store.getters.getYatteeUsername)
const yatteePassword = ref(store.getters.getYatteePassword)
watch(() => store.getters.getYatteeServerUrl, value => { yatteeServerUrl.value = value })
watch(() => store.getters.getYatteeUsername, value => { yatteeUsername.value = value })
watch(() => store.getters.getYatteePassword, value => { yatteePassword.value = value })
const yatteeProxyVideos = computed(() => store.getters.getYatteeProxyVideos)

const yatteeConnectionTesting = ref(false)
const yatteeConnectionStatus = ref('')

/**
 * @param {string} value
 */
function handleYatteeServerUrlInput(value) {
  yatteeServerUrl.value = value.trim()
  yatteeConnectionStatus.value = ''
  store.dispatch('updateYatteeServerUrl', yatteeServerUrl.value)
}

/**
 * @param {string} value
 */
function handleYatteeUsernameInput(value) {
  yatteeUsername.value = value
  yatteeConnectionStatus.value = ''
  store.dispatch('updateYatteeUsername', value)
}

/**
 * @param {string} value
 */
function handleYatteePasswordInput(value) {
  yatteePassword.value = value
  yatteeConnectionStatus.value = ''
  store.dispatch('updateYatteePassword', value)
}

/**
 * @param {boolean} value
 */
function updateYatteeProxyVideos(value) {
  store.dispatch('updateYatteeProxyVideos', value)
}

async function testYatteeConnection() {
  if (yatteeConnectionTesting.value) return

  yatteeConnectionTesting.value = true
  yatteeConnectionStatus.value = t('Settings.General Settings.Yattee Server.Testing')

  try {
    const result = await checkYatteeServer(
      normalizeYatteeServerUrl(yatteeServerUrl.value),
      createYatteeAuthorization(yatteeUsername.value, yatteePassword.value),
      // Like the API requests, the check uses native HTTP on mobile, but the player uses the WebView
      IS_CAPACITOR
        ? { fetch: (url, init) => capacitorHttpFetch(url, { ...init, allowHttp: true }), mediaFetch: fetch, requireHttps: !IS_IOS }
        : undefined
    )

    yatteeConnectionStatus.value = result.ok
      ? t('Settings.General Settings.Yattee Server.Connected', { version: result.version ?? '' }).trim()
      : getYatteeConnectionErrorMessage(result)
  } finally {
    yatteeConnectionTesting.value = false
  }
}

/**
 * @param {{ error: import('../../../helpers/api/yattee').YatteeConnectionError, status?: number }} result
 */
function getYatteeConnectionErrorMessage({ error, status }) {
  switch (error) {
    case 'invalid-url':
      return t('Settings.General Settings.Yattee Server.Errors.Invalid URL')
    case 'unreachable':
      return t('Settings.General Settings.Yattee Server.Errors.Unreachable')
    case 'cors':
      return t('Settings.General Settings.Yattee Server.Errors.Media not allowed', { origins: 'https://localhost,capacitor://localhost' })
    case 'https-required':
      return t('Yattee Server.Errors.HTTPS required')
    case 'not-yattee':
      return t('Settings.General Settings.Yattee Server.Errors.Not a Yattee server')
    case 'credentials-required':
      return t('Settings.General Settings.Yattee Server.Errors.Credentials required')
    case 'invalid-credentials':
      return t('Settings.General Settings.Yattee Server.Errors.Invalid credentials')
    case 'rate-limited':
      return t('Settings.General Settings.Yattee Server.Errors.Rate limited')
    default:
      return t('Settings.General Settings.Yattee Server.Errors.Server error', { status })
  }
}

/** @type {import('vue').ComputedRef<string[]>} */
const invidiousInstancesList = computed(() => store.getters.getInvidiousInstancesList)

/** @type {import('vue').ComputedRef<string>} */
const currentInvidiousInstance = computed(() => store.getters.getCurrentInvidiousInstance)

onBeforeUnmount(() => {
  if (currentInvidiousInstance.value === '') {
    // FIXME: If we call an action from here, there's no guarantee it will finish
    // before the component is destroyed, which could bring up some problems
    // Since I can't see any way to await it (because lifecycle hooks must be
    // synchronous), unfortunately, we have to copy/paste the logic
    // from the `setRandomCurrentInvidiousInstance` action onto here
    // Fix when we migrate to Pinia
    const instanceList = invidiousInstancesList.value
    store.commit('setCurrentInvidiousInstance', randomArrayItem(instanceList))
  }
})

// Keeps what the user types, including credentials, until the field loses focus.
const invidiousInstanceInput = ref(currentInvidiousInstance.value)
watch(currentInvidiousInstance, instance => {
  if (splitInvidiousInstanceCredentials(invidiousInstanceInput.value).instance !== instance) {
    invidiousInstanceInput.value = instance
  }
})

/** @param {string} value */
function applyInvidiousInstanceInput(value) {
  // A URL such as https://user:password@instance.example also sets the credentials.
  const { instance, credentials } = splitInvidiousInstanceCredentials(value)
  if (credentials) store.dispatch('updateInvidiousInstanceCredentials', credentials)
  store.commit('setCurrentInvidiousInstance', instance)
}

/** @type {string | null} the typed address that is not applied yet */
let pendingInvidiousInstance = null
const setCurrentInvidiousInstanceBounce = debounce((/** @type {string} */ instance) => {
  pendingInvidiousInstance = null
  applyInvidiousInstanceInput(instance)
}, 500)

/**
 * @param {string} input
 */
function handleInvidiousInstanceInput(input) {
  let instance = input
  // If NOT something like https:// (1-2 slashes), remove trailing slash
  if (!/^https?:\/{1,2}$/.test(input)) {
    instance = input.replace(/\/$/, '')
  }

  invidiousInstanceInput.value = input
  pendingInvidiousInstance = instance
  setCurrentInvidiousInstanceBounce(instance)
}

function handleInvidiousInstanceBlur() {
  // Apply a typed address now, so credentials entered next belong to it.
  if (pendingInvidiousInstance !== null) {
    setCurrentInvidiousInstanceBounce.cancel()
    applyInvidiousInstanceInput(pendingInvidiousInstance)
    pendingInvidiousInstance = null
  }
  const { instance, credentials } = splitInvidiousInstanceCredentials(invidiousInstanceInput.value)
  // Only the masked password field shows the password from now on.
  if (credentials) invidiousInstanceInput.value = /** @type {string} */ (instance)
}

/** The saved credentials, if they belong to the current instance. */
const invidiousCredentials = computed(() => getInvidiousInstanceCredentials(
  store.getters.getInvidiousInstanceCredentials, store.getters.getCurrentInvidiousInstanceUrl
))
const invidiousUsername = ref('')
const invidiousPassword = ref('')
watch(invidiousCredentials, credentials => {
  invidiousUsername.value = credentials?.username ?? ''
  invidiousPassword.value = credentials?.password ?? ''
}, { immediate: true })

function saveInvidiousCredentials() {
  const username = invidiousUsername.value
  const password = invidiousPassword.value
  store.dispatch('updateInvidiousInstanceCredentials', username === '' && password === ''
    ? null
    : { instance: store.getters.getCurrentInvidiousInstanceUrl, username, password })
}

/** @param {string} value */
function handleInvidiousUsernameInput(value) {
  invidiousUsername.value = value
  saveInvidiousCredentials()
}

/** @param {string} value */
function handleInvidiousPasswordInput(value) {
  invidiousPassword.value = value
  saveInvidiousCredentials()
}

/** @type {import('vue').ComputedRef<string>} */
const defaultInvidiousInstance = computed(() => store.getters.getDefaultInvidiousInstance)

function handleSetDefaultInstanceClick() {
  const instance = currentInvidiousInstance.value
  store.dispatch('updateDefaultInvidiousInstance', instance)

  const message = t('Default Invidious instance has been set to {instance}', { instance })
  showToast({ message: message, icon: ['fas', 'check'] })
}

function handleClearDefaultInstanceClick() {
  store.dispatch('updateDefaultInvidiousInstance', '')
  showToast({ message: t('Default Invidious instance has been cleared'), icon: ['fas', 'trash'] })
}
</script>
