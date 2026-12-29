<template>
  <section
    class="accountManagement syncCard settingsCard"
    :aria-labelledby="headingId"
  >
    <div class="managementHeader">
      <div class="syncCardTitle">
        <span
          class="syncCardIcon"
          aria-hidden="true"
        >
          <FtIcon :icon="['fas', 'devices']" />
        </span>
        <div>
          <h3 :id="headingId">
            {{ t('Settings.Sync Settings.Devices') }}
          </h3>
          <p>{{ t('Settings.Sync Settings.Devices Hint') }}</p>
        </div>
      </div>
      <FtIconButton
        class="managementAction"
        :title="t('Settings.Sync Settings.Refresh Devices')"
        :icon="['fas', 'arrows-rotate']"
        :disabled="loading || actionBusy"
        :padding="11"
        :size="20"
        theme="primary"
        @click="loadSessions"
      />
    </div>

    <FtLoader v-if="loading" />
    <p
      v-else-if="error"
      class="managementError"
      role="alert"
    >
      {{ error }}
    </p>
    <ul
      v-else
      class="syncCardList"
    >
      <li
        v-for="session in sessions"
        :key="session.id"
        class="sessionCard"
        :class="{ currentSession: session.current }"
      >
        <span
          class="sessionDeviceIcon"
          aria-hidden="true"
        >
          <FtIcon :icon="getSyncServerDeviceIcon(session.deviceInfo.platform)" />
        </span>
        <div class="sessionContent">
          <div class="sessionSummary">
            <h4>{{ session.deviceInfo.name }}</h4>
            <span
              v-if="session.current"
              class="currentBadge"
            >
              {{ t('Settings.Sync Settings.Current Device') }}
            </span>
          </div>
          <dl class="sessionDetails">
            <div v-if="systemLabel(session.deviceInfo)">
              <dt>
                <FtIcon
                  :icon="['fas', 'display']"
                />
                {{ t('Settings.Sync Settings.Operating System') }}
              </dt>
              <dd>{{ systemLabel(session.deviceInfo) }}</dd>
            </div>
            <div>
              <dt>
                <FtIcon
                  :icon="['fas', 'calendar-days']"
                />
                {{ t('Settings.Sync Settings.Session Created') }}
              </dt>
              <dd><time :datetime="isoDate(session.created_at)">{{ dateLabel(session.created_at) }}</time></dd>
            </div>
            <div>
              <dt>
                <FtIcon
                  :icon="['fas', 'clock']"
                />
                {{ t('Settings.Sync Settings.Last Active') }}
              </dt>
              <dd>
                <time
                  :datetime="isoDate(session.last_active_at)"
                  :title="dateLabel(session.last_active_at)"
                >{{ relativeDateLabel(session.last_active_at) }}</time>
              </dd>
            </div>
            <div>
              <dt>
                <FtIcon
                  :icon="['fas', 'clock-rotate-left']"
                />
                {{ t('Settings.Sync Settings.Session Expires') }}
              </dt>
              <dd><time :datetime="isoDate(session.expires_at)">{{ dateLabel(session.expires_at) }}</time></dd>
            </div>
          </dl>
        </div>
        <div class="sessionActions">
          <FtIconButton
            class="sessionAction"
            :title="t('Settings.Sync Settings.Rename Device')"
            :icon="['fas', 'pen-to-square']"
            :disabled="actionBusy"
            :padding="11"
            :size="20"
            theme="base"
            @click="openRenamePrompt(session)"
          />
          <FtIconButton
            class="sessionAction"
            :title="t('Settings.Sync Settings.Revoke Session')"
            :icon="['fas', 'trash']"
            :disabled="actionBusy"
            :padding="11"
            :size="20"
            theme="destructive"
            @click="openRevokePrompt(session)"
          />
        </div>
      </li>
    </ul>

    <FtPrompt
      v-if="sessionToRename"
      :label="t('Settings.Sync Settings.Rename Device')"
      theme="readable-width"
      :busy="actionBusy"
      @click="closeRenamePrompt"
    >
      <div class="promptContent renameForm">
        <FtInput
          :icon="['fas', 'devices']"
          :label="t('Settings.Sync Settings.Device Name')"
          :placeholder="t('Form Inputs.Example', { example: t('Settings.Sync Settings.Desktop Device') })"
          :show-action-button="false"
          :value="renamedDeviceName"
          show-label
          @input="renamedDeviceName = $event"
          @keydown.enter="renameDevice"
        />
        <p
          v-if="promptError"
          class="managementError"
          role="alert"
        >
          {{ promptError }}
        </p>
        <FtFlexBox class="promptActions">
          <FtButton
            :label="t('Settings.Sync Settings.Save Device Name')"
            :icon="['fas', 'floppy-disk']"
            :disabled="actionBusy"
            @click="renameDevice"
          />
          <FtButton
            :label="t('Cancel')"
            :icon="['fas', 'xmark']"
            :disabled="actionBusy"
            @click="closeRenamePrompt"
          />
        </FtFlexBox>
      </div>
    </FtPrompt>

    <FtPrompt
      v-if="sessionToRevoke"
      :label="t('Settings.Sync Settings.Revoke Session Confirmation')"
      theme="readable-width"
      :busy="actionBusy"
      @click="closeRevokePrompt"
    >
      <div class="promptContent">
        <p>
          {{ sessionToRevoke.current
            ? t('Settings.Sync Settings.Revoke Current Session Warning')
            : t('Settings.Sync Settings.Revoke Session Warning', { device: sessionToRevoke.deviceInfo.name })
          }}
        </p>
        <p v-if="revokeDeletesTabs">
          {{ t('Settings.Sync Settings.Revoke Session Tabs Warning') }}
        </p>
        <p
          v-if="promptError"
          class="managementError"
          role="alert"
        >
          {{ promptError }}
        </p>
        <FtFlexBox class="promptActions">
          <FtButton
            :label="t('Settings.Sync Settings.Confirm Revoke Session')"
            :icon="['fas', 'trash']"
            theme="destructive"
            :disabled="actionBusy"
            @click="revokeSession"
          />
          <FtButton
            :label="t('Cancel')"
            :icon="['fas', 'xmark']"
            :disabled="actionBusy"
            @click="closeRevokePrompt"
          />
        </FtFlexBox>
      </div>
    </FtPrompt>
  </section>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, onMounted, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../../FtButton/FtButton.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtIconButton from '../../FtIconButton/FtIconButton.vue'
import FtInput from '../../FtInput/FtInput.vue'
import FtLoader from '../../FtLoader/FtLoader.vue'
import FtPrompt from '../../FtPrompt/FtPrompt.vue'

import { useRelativeTimeClock } from '../../../composables/useRelativeTimeClock'
import { formatMediumDateTime } from '../../../helpers/dateFormat'
import { SyncServerClient } from '../../../helpers/sync-server'
import { isSessionExpiredError } from '../../../helpers/sync-server-errors'
import {
  decryptSyncServerDeviceInfo,
  getSyncServerDeviceIcon,
  encryptSyncServerDeviceInfo,
  getCurrentSyncServerDeviceInfo,
  isValidSyncServerDeviceId,
  orderSyncServerAccountSessions,
} from '../../../helpers/sync-server-sessions'
import { isValidSyncServerDeviceName } from '../../../helpers/sync-server-protocol'
import { getRelativeTimeFromDate, showToast } from '../../../helpers/utils'
import store from '../../../store/index'

const props = defineProps({
  serverUrl: {
    type: String,
    required: true,
  },
  token: {
    type: String,
    required: true,
  },
  privacyKey: {
    type: String,
    required: true,
  },
  deviceId: {
    type: String,
    required: true,
  },
  deviceName: {
    type: String,
    required: true,
  },
})
const emit = defineEmits(['current-revoked', 'password-login-changed'])

const { locale, t } = useI18n()
const headingId = useId()
const dateFormat = computed(() => store.getters.getDateFormat)
const timeFormat = computed(() => store.getters.getTimeFormat)
const relativeTimeNow = useRelativeTimeClock()
const loading = ref(true)
const actionBusy = ref(false)
const error = ref('')
const sessions = ref([])
const sessionToRename = ref(null)
const renamedDeviceName = ref('')
const sessionToRevoke = ref(null)
const revokeDeletesTabs = ref(false)
const revokeTabsDeleted = ref(false)
const revokeAccessRevoked = ref(false)
const promptError = ref('')

function client(token = props.token) {
  return new SyncServerClient(props.serverUrl, token)
}

/** Stays the same after a password change, unlike the token. */
const currentAccount = () => `${store.getters.getSyncServerUrl}\n${store.getters.getSyncServerUsername}`

function dateLabel(timestamp) {
  return formatMediumDateTime(timestamp, locale.value, dateFormat.value, timeFormat.value, 'medium')
}

function relativeDateLabel(timestamp) {
  return getRelativeTimeFromDate(timestamp, true, true, relativeTimeNow.value)
}

function isoDate(timestamp) {
  return new Date(timestamp).toISOString()
}

function systemLabel(deviceInfo) {
  const platformNames = {
    android: 'Android',
    darwin: 'macOS',
    freebsd: 'FreeBSD',
    ios: 'iOS',
    linux: 'Linux',
    openbsd: 'OpenBSD',
    web: 'Web',
    win32: 'Windows',
  }
  const platform = platformNames[deviceInfo.platform] || deviceInfo.platform
  return [platform && `${platform}${deviceInfo.release ? ` ${deviceInfo.release}` : ''}`, deviceInfo.architecture]
    .filter(Boolean)
    .join(' · ')
}

async function handleRequestError(requestError, requestToken, target = error) {
  if (isSessionExpiredError(requestError)) {
    if (requestToken !== store.getters.getSyncServerToken) return
    // Expiry keeps the account, so signing in again resumes it.
    await store.dispatch('expireSyncServerSession', requestToken)
    return
  }
  target.value = requestError?.message || t('Settings.Sync Settings.Account Management Failed')
}

async function loadSessions(token = props.token) {
  loading.value = true
  error.value = ''
  const requestClient = client(token)
  try {
    const response = await requestClient.getAccountSessions()
    if (!response || !Array.isArray(response.sessions)) throw new Error()
    emit('password-login-changed', response.password_login === true)
    const { name, ...currentSystemInfo } = await getCurrentSyncServerDeviceInfo()
    const devices = {}
    sessions.value = orderSyncServerAccountSessions(await Promise.all(response.sessions.map(async session => {
      if (!session || typeof session.id !== 'string' ||
          !isValidSyncServerDeviceId(session.device_id) ||
          typeof session.current !== 'boolean' ||
          !['created_at', 'last_active_at', 'expires_at'].every(field => (
            Number.isSafeInteger(session[field]) && session[field] > 0
          ))) {
        throw new Error()
      }
      let deviceInfo = {
        name: t('Settings.Sync Settings.Unknown Device'),
        platform: '',
        architecture: '',
        release: '',
      }
      let deviceInfoDecrypted = false
      // Another account can have signed in since, which must not get this one's device ID.
      if (session.current && session.device_id !== props.deviceId && requestClient.token === store.getters.getSyncServerToken) {
        await store.dispatch('updateSyncServerDeviceId', session.device_id)
      }
      if (session.encrypted_device_info) {
        try {
          deviceInfo = await decryptSyncServerDeviceInfo(
            session.encrypted_device_info,
            props.privacyKey,
            session.device_id
          )
          deviceInfoDecrypted = true
        } catch {}
      }
      const currentSystemInfoChanged = session.current && props.deviceName && (
        !deviceInfoDecrypted ||
        deviceInfo.platform !== currentSystemInfo.platform ||
        deviceInfo.architecture !== currentSystemInfo.architecture ||
        deviceInfo.release !== currentSystemInfo.release
      )
      if (currentSystemInfoChanged) {
        deviceInfo = {
          name: deviceInfoDecrypted && isValidSyncServerDeviceName(deviceInfo.name)
            ? deviceInfo.name
            : props.deviceName,
          ...currentSystemInfo,
        }
        session.encrypted_device_info = await encryptSyncServerDeviceInfo(
          deviceInfo,
          props.privacyKey,
          session.device_id
        )
        await requestClient.updateAccountSession(session.id, session.encrypted_device_info)
      }
      if (deviceInfoDecrypted || currentSystemInfoChanged) {
        devices[session.device_id] = { name: deviceInfo.name, platform: deviceInfo.platform }
      }
      return { ...session, deviceInfo }
    })))
    if (requestClient.token === store.getters.getSyncServerToken) {
      store.commit('setSyncServerDevices', devices)
    }
  } catch (requestError) {
    await handleRequestError(requestError, requestClient.token)
  } finally {
    requestClient.cancel()
    loading.value = false
  }
}

function openRenamePrompt(session) {
  promptError.value = ''
  sessionToRename.value = session
  renamedDeviceName.value = session.deviceInfo.name
}

function closeRenamePrompt() {
  sessionToRename.value = null
  renamedDeviceName.value = ''
  promptError.value = ''
}

async function renameDevice() {
  const session = sessionToRename.value
  if (!session || actionBusy.value) return
  const name = renamedDeviceName.value.trim()
  if (!name) {
    promptError.value = t('Settings.Sync Settings.Device Name Required')
    return
  }
  if (!isValidSyncServerDeviceName(name)) {
    promptError.value = t('Settings.Sync Settings.Device Name Invalid')
    return
  }

  actionBusy.value = true
  promptError.value = ''
  const requestClient = client()
  const account = currentAccount()
  try {
    const encryptedDeviceInfo = await encryptSyncServerDeviceInfo(
      { ...session.deviceInfo, name },
      props.privacyKey,
      session.device_id
    )
    await requestClient.updateAccountSession(session.id, encryptedDeviceInfo)
    // Another account can have signed in since, which keeps its own name for this device.
    if (session.current && account === currentAccount()) await store.dispatch('updateSyncServerDeviceName', name)
    sessionToRename.value = null
    renamedDeviceName.value = ''
    showToast({
      message: t('Settings.Sync Settings.Device Renamed'),
      icon: ['fas', 'pen-to-square'],
    })
    await loadSessions()
  } catch (requestError) {
    await handleRequestError(requestError, requestClient.token, promptError)
  } finally {
    requestClient.cancel()
    actionBusy.value = false
  }
}

function openRevokePrompt(session) {
  promptError.value = ''
  revokeTabsDeleted.value = false
  revokeAccessRevoked.value = false
  revokeDeletesTabs.value = !hasOtherDeviceLogins(session, sessions.value)
  sessionToRevoke.value = session
}

function closeRevokePrompt() {
  sessionToRevoke.value = null
  promptError.value = ''
}

function hasOtherDeviceLogins(session, accountSessions) {
  return accountSessions.some(other => other.id !== session.id && other.device_id === session.device_id)
}

async function revokeSession() {
  const session = sessionToRevoke.value
  if (!session || actionBusy.value) return
  actionBusy.value = true
  promptError.value = ''
  const requestClient = client()
  // The account whose session this revokes, see `disconnectSyncServer`
  const account = { url: store.getters.getSyncServerUrl, username: store.getters.getSyncServerUsername }
  try {
    const response = await requestClient.getAccountSessions()
    if (!Array.isArray(response?.sessions)) throw new Error(t('Settings.Sync Settings.Account Management Failed'))
    const accountSessions = response.sessions
    const sessionActive = accountSessions.some(other => other.id === session.id)
    const deletesTabs = !hasOtherDeviceLogins(session, accountSessions)
    if (deletesTabs && !revokeDeletesTabs.value) {
      revokeDeletesTabs.value = true
      return
    }
    // Clean up while this login can still retry the operation, including when
    // revoking the current device. Another login may still use the same tabs.
    if (deletesTabs && (sessionActive || session.current) && !revokeAccessRevoked.value) {
      const result = await store.dispatch('deleteSyncServerDeviceSessions', {
        syncDeviceId: session.device_id,
        accountSessionId: session.id,
        expectedToken: requestClient.token,
      })
      if (!result) return
      if (result === true) revokeTabsDeleted.value = true
    }
    if (sessionActive && !revokeAccessRevoked.value) await requestClient.revokeAccountSession(session.id)
    revokeAccessRevoked.value = true
    // Released clients cannot honor pending upload blocks. With another
    // login's credentials, remove anything they uploaded before their DELETE.
    // Also finish cleanup when revocation succeeded but its response was lost.
    if (deletesTabs && !session.current) {
      const result = await store.dispatch('deleteSyncServerDeviceSessions', {
        syncDeviceId: session.device_id,
        accountSessionId: session.id,
        expectedToken: requestClient.token,
      })
      if (!result) return
      if (result === true) revokeTabsDeleted.value = true
    }
    sessionToRevoke.value = null
    showToast({
      message: t('Settings.Sync Settings.Session Revoked'),
      icon: ['fas', 'trash'],
    })
    if (session.current) {
      emit('current-revoked', { token: requestClient.token, account, revoked: true })
      return
    }
    await loadSessions()
  } catch (requestError) {
    // The server already ended this device's session, such as by a revocation
    // whose response was lost, so the device disconnects as asked.
    if (session.current && isSessionExpiredError(requestError)) {
      sessionToRevoke.value = null
      emit('current-revoked', { token: requestClient.token, account, revoked: true })
      return
    }
    await handleRequestError(requestError, requestClient.token, promptError)
    if (revokeAccessRevoked.value && promptError.value) {
      promptError.value = `${t('Settings.Sync Settings.Session Revoked')}: ${promptError.value}`
    } else if (revokeTabsDeleted.value && promptError.value) {
      promptError.value = t('Settings.Sync Settings.Revoke Session Partial Failure')
    }
  } finally {
    requestClient.cancel()
    actionBusy.value = false
  }
}

defineExpose({ loadSessions })
onMounted(loadSessions)
</script>

<style scoped src="./syncCard.css" />
<style scoped src="./SyncAccountManagement.css" />
