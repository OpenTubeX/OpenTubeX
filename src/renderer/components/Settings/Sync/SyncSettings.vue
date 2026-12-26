<template>
  <FtSettingsSection
    class="syncSettings"
    :title="t('Settings.Sync Settings.Sync Settings')"
    :icon="['fas', 'arrows-rotate']"
  >
    <p class="description">
      {{ t('Settings.Sync Settings.Description') }}
    </p>
    <div class="settingsRows">
      <FtSettingsRow
        :title="t('Settings.Sync Settings.Enable Sync')"
        :icon="['fas', 'arrows-rotate']"
      >
        <FtToggleSwitch
          :label="t('Settings.Sync Settings.Enable Sync')"
          hide-label
          :default-value="syncEnabled"
          :is-changed="syncEnabled"
          @change="setSyncEnabled"
          @reset="setSyncEnabled(false)"
        />
      </FtSettingsRow>
    </div>
    <template v-if="syncEnabled">
      <FtTabs
        v-if="!connected"
        class="authTabs"
        variant="segmented"
      >
        <button
          v-for="mode in authModes"
          :id="`${authFormId}-${mode.id}`"
          :key="mode.id"
          type="button"
          class="authTab"
          role="tab"
          :aria-controls="authFormId"
          :aria-selected="authMode === mode.id"
          :tabindex="authMode === mode.id ? 0 : -1"
          :disabled="authenticating || oidcPending === 'login'"
          @click="authMode = mode.id"
          @keydown.left.right.home.end.prevent="switchAuthMode"
        >
          <FtIcon
            :icon="mode.icon"
            aria-hidden="true"
          />
          {{ mode.label }}
        </button>
      </FtTabs>
      <FtFlexBox
        :id="connected ? undefined : authFormId"
        class="fields"
        :role="connected ? undefined : 'tabpanel'"
        :aria-labelledby="connected ? undefined : `${authFormId}-${authMode}`"
      >
        <FtInput
          :icon="['fas', 'link']"
          :label="t('Settings.Sync Settings.Server URL')"
          placeholder="https://sync.example.com"
          :show-action-button="false"
          :data-list="syncServerInstances"
          :value="serverUrl"
          :disabled="connected || authenticating"
          show-label
          @input="serverUrl = $event"
          @blur="saveServerUrl"
        />
        <FtInput
          v-if="!connected || !oidcAccount"
          :icon="['fas', 'circle-user']"
          :label="t('Settings.Sync Settings.Username')"
          :placeholder="t('Form Inputs.Example', { example: 'alex' })"
          :show-action-button="false"
          :value="connected ? savedUsername : username"
          :disabled="connected || serverCredentialsDisabled"
          show-label
          @input="username = $event"
        />
        <FtInput
          v-if="!connected"
          :icon="['fas', 'lock']"
          :label="t('Settings.Password Dialog.Password')"
          :placeholder="t('Form Inputs.Enter Password Hint')"
          :show-action-button="false"
          :value="password"
          :disabled="serverCredentialsDisabled"
          input-type="password"
          show-label
          @input="password = $event"
          @keydown.enter="authenticate(authMode)"
        />
        <FtInput
          v-if="showPrivacyPassphrase"
          :icon="['fas', 'key']"
          :label="t('Settings.Sync Settings.Privacy Passphrase')"
          :placeholder="t('Form Inputs.Encryption Passphrase Hint')"
          :show-action-button="false"
          :value="privacyPassphrase"
          :disabled="serverCredentialsDisabled"
          input-type="password"
          show-label
          @input="privacyPassphrase = $event"
          @keydown.enter="authenticate('login')"
        />
      </FtFlexBox>
      <p
        v-if="privacyPolicyUrl"
        class="privacyPolicy"
      >
        <a :href="privacyPolicyUrl">
          {{ t('Settings.Sync Settings.Privacy Policy') }}
        </a>
      </p>
      <p
        v-if="showPrivacyPassphrase"
        class="privacyHint"
      >
        {{ savedKeyResumesLogin
          ? t('Settings.Sync Settings.Saved Privacy Key Login Hint')
          : t('Settings.Sync Settings.Privacy Passphrase Login Hint') }}
      </p>
      <p
        v-else-if="!connected && authMode === 'register' && serverPrivacySupported === true"
        class="privacyHint"
      >
        {{ t('Settings.Sync Settings.Register Recovery Phrase Hint') }}
      </p>
      <p
        v-if="!connected && serverCheckStatus === 'checking'"
        class="serverCheckStatus"
        aria-live="polite"
      >
        {{ t('Settings.Sync Settings.Checking Server') }}
      </p>
      <p
        v-if="!connected && serverPrivacySupported === false"
        class="privacyWarning"
        role="status"
      >
        {{ t('Settings.Sync Settings.Enhanced Privacy Unsupported') }}
      </p>

      <div
        v-if="busy && syncProgress"
        class="syncProgress"
        aria-live="polite"
      >
        <div class="syncProgressLabel">
          <span>{{ syncProgressLabel }}</span>
          <span>
            {{ t('Settings.Sync Settings.Sync progress percentage', {
              percentage: syncProgress.percentage,
            }) }}
          </span>
        </div>
        <div
          class="syncProgressTrack"
          role="progressbar"
          :aria-label="syncProgressLabel"
          :aria-valuenow="syncProgress.percentage"
          aria-valuemin="0"
          aria-valuemax="100"
        >
          <div
            class="syncProgressFill"
            :style="{ inlineSize: `${syncProgress.percentage}%` }"
          />
        </div>
      </div>
      <FtLoader v-else-if="busy" />
      <p
        v-if="errorMessage"
        class="error"
        role="alert"
      >
        {{ errorMessage }}
      </p>

      <template v-if="connected">
        <p class="connectionStatus">
          {{ oidcAccount
            ? t('Settings.Sync Settings.Connected with Single Sign-On')
            : t('Settings.Sync Settings.Connected as', { username: savedUsername }) }}
        </p>
        <p
          v-if="privacyMode === 'enhanced'"
          class="privacyStatus"
        >
          {{ t('Settings.Sync Settings.Enhanced Privacy Enabled') }}
        </p>
        <p
          v-else-if="privacyMode === 'legacy'"
          class="privacyWarning"
          role="alert"
        >
          {{ t('Settings.Sync Settings.Enhanced Privacy Unsupported') }}
        </p>
        <div
          v-if="autoSyncPaused"
          class="autoSyncPaused"
          role="status"
        >
          <p>{{ t('Settings.Sync Settings.Automatic Sync Paused') }}</p>
          <FtButton
            :label="t('Settings.Sync Settings.Review Deletions')"
            :icon="['fas', 'arrows-rotate']"
            :disabled="busy"
            @click="syncNow"
          />
        </div>
        <div class="settingsRows">
          <FtSettingsRow
            :title="t('Settings.Sync Settings.Sync Automatically')"
            :icon="['fas', 'clock']"
          >
            <FtToggleSwitch
              :label="t('Settings.Sync Settings.Sync Automatically')"
              hide-label
              :default-value="autoSync"
              performance-impact-key="syncServerAutoSync"
              :is-changed="!autoSync"
              @change="setAutoSync"
              @reset="setAutoSync(true)"
            />
          </FtSettingsRow>
          <FtSettingSwitchRow
            v-if="!autoSync"
            setting="moveSyncToAppHeader"
            :title="t('Settings.Sync Settings.Move Sync Now to App Header')"
            :icon="['fas', 'arrows-rotate']"
          />
          <FtSettingsRow
            v-for="collection in syncCollections"
            :key="collection.id"
            :title="collection.label"
            :icon="collection.icon"
          >
            <FtToggleSwitch
              :label="collection.label"
              hide-label
              :default-value="collection.enabled"
              :disabled="busy || collection.unsupported"
              :is-changed="collection.enabled !== (collection.defaultEnabled ?? true)"
              @change="setCollectionSync(collection.id, collection.reason, $event)"
              @reset="setCollectionSync(collection.id, collection.reason, collection.defaultEnabled ?? true)"
            />
            <template
              v-if="collection.id === 'Sessions' && collection.enabled"
              #details
            >
              <FtToggleSwitch
                :label="t('Settings.Sync Settings.Use Shared Tabs')"
                :default-value="sharedTabsEnabled || showSharedTabsPrompt"
                :disabled="busy"
                compact
                :is-changed="sharedTabsEnabled"
                @change="setSharedTabs"
                @reset="setSharedTabs(false)"
              />
            </template>
          </FtSettingsRow>
        </div>
        <p
          v-if="lastSyncLabel"
          class="lastSync"
        >
          {{ t('Settings.Sync Settings.Last synced', { date: lastSyncLabel }) }}
        </p>
        <p
          v-if="historySupported === false"
          class="compatibilityWarning"
        >
          {{ t('Settings.Sync Settings.History not supported') }}
        </p>
        <p
          v-if="settingsSupported === false"
          class="compatibilityWarning"
        >
          {{ t('Settings.Sync Settings.Settings not supported') }}
        </p>
        <p
          v-if="showSeparateProfilesUnsupported"
          class="compatibilityWarning"
        >
          {{ t('Settings.Sync Settings.Separate profiles not supported') }}
        </p>
        <FtButtonGroup class="actions">
          <SyncPairing
            :connected="connected"
            :supported="pairingSupported"
            :disabled="busy || privacyMode !== 'enhanced' || !privacyKey || !privacySalt || !currentDeviceId"
            :server-url="serverUrl"
            :username="savedUsername"
            :privacy-key="privacyKey"
            :privacy-salt="privacySalt"
            :device-id="currentDeviceId"
            @paired="pairingCompleted"
          />
          <FtButton
            :label="t('Settings.Sync Settings.Sync Now')"
            :icon="['fas', 'arrows-rotate']"
            :disabled="busy"
            @click="syncNow"
          />
          <FtButton
            :label="t('Settings.Sync Settings.Disconnect')"
            :icon="['fas', 'right-from-bracket']"
            :disabled="busy || accountActionBusy"
            @click="disconnect()"
          />
          <FtButton
            v-if="accountSessionsSupported && passwordLogin"
            :label="t('Settings.Sync Settings.Change Password')"
            :icon="['fas', 'key']"
            :disabled="busy || accountActionBusy"
            @click="openPasswordPrompt"
          />
          <FtButton
            :label="t('Settings.Sync Settings.Delete Account')"
            theme="destructive"
            variant="tonal"
            :icon="['fas', 'trash']"
            :disabled="busy || accountActionBusy"
            @click="openDeleteAccountPrompt"
          />
        </FtButtonGroup>
        <p
          v-if="showPairingUnavailable"
          class="serverCheckStatus"
        >
          {{ t('Settings.Sync Settings.Pairing Unavailable') }}
        </p>
        <SyncActivity v-if="store.getters.getSyncServerLiveSupported" />
        <SyncAccountManagement
          v-if="accountSessionsSupported"
          ref="accountManagement"
          :server-url="serverUrl"
          :token="syncServerToken"
          :privacy-key="privacyKey"
          :device-id="currentDeviceId"
          :device-name="currentDeviceName"
          @current-revoked="disconnect"
          @password-login-changed="passwordLogin = $event"
        />
      </template>
      <FtButtonGroup
        v-else-if="!busy"
        class="actions"
      >
        <template v-if="authMode === 'login'">
          <SyncPairing
            :connected="connected"
            :supported="pairingSupported"
            :disabled="pairingActionDisabled"
            :server-url="serverUrl"
            :username="username"
            :device-id="currentDeviceId"
            @paired="pairingCompleted"
          />
          <FtButton
            :label="t('Settings.Sync Settings.Log In')"
            :icon="['fas', 'right-to-bracket']"
            background-color="var(--primary-color)"
            text-color="var(--text-with-main-color)"
            :disabled="loginDisabled"
            @click="authenticate('login')"
          />
        </template>
        <FtButton
          v-else
          :label="t('Settings.Sync Settings.Register')"
          :icon="['fas', 'user-plus']"
          background-color="var(--primary-color)"
          text-color="var(--text-with-main-color)"
          :disabled="authenticationActionsDisabled"
          @click="authenticate('register')"
        />
        <FtButton
          v-if="oidcLogin && oidcPending !== 'login'"
          :label="oidcLabel"
          :icon="['fas', 'arrow-up-right-from-square']"
          :disabled="oidcLoginDisabled"
          @click="loginWithOidc"
        />
        <FtButton
          v-if="oidcPending === 'login'"
          :label="t('Cancel')"
          :icon="['fas', 'xmark']"
          @click="store.dispatch('cancelSyncServerOidc')"
        />
      </FtButtonGroup>
      <p
        v-if="!connected && oidcPending === 'login'"
        class="serverCheckStatus"
        aria-live="polite"
      >
        {{ t('Settings.Sync Settings.Continue in Browser') }}
      </p>
      <p
        v-else-if="!connected && !busy && showPairingUnavailable"
        class="serverCheckStatus"
      >
        {{ t('Settings.Sync Settings.Pairing Unavailable') }}
      </p>
      <FtPrompt
        v-if="recoveryPhrasePrompt"
        :label="{
          save: t('Settings.Sync Settings.Save Your Recovery Phrase'),
          confirm: t('Settings.Sync Settings.Confirm Your Recovery Phrase'),
          custom: t('Settings.Sync Settings.Choose a Custom Passphrase'),
        }[recoveryPhrasePrompt.step]"
        theme="readable-width"
        @click="recoveryPhrasePrompt = null"
      >
        <template v-if="recoveryPhrasePrompt.step === 'save'">
          <p>{{ t('Settings.Sync Settings.Recovery Phrase Warning') }}</p>
          <ol class="recoveryPhraseWords">
            <li
              v-for="(word, index) in recoveryPhrasePrompt.words"
              :key="index"
            >
              {{ word }}
            </li>
          </ol>
          <FtFlexBox class="actions">
            <FtButton
              :label="t('Settings.Sync Settings.Copy Recovery Phrase')"
              :icon="['fas', 'copy']"
              @click="copyRecoveryPhrase"
            />
            <FtButton
              :label="t('Settings.Sync Settings.Use Custom Passphrase')"
              :icon="['fas', 'key']"
              @click="showCustomPassphrase"
            />
          </FtFlexBox>
          <FtFlexBox class="actions">
            <FtButton
              :label="t('Cancel')"
              :icon="['fas', 'xmark']"
              @click="recoveryPhrasePrompt = null"
            />
            <FtButton
              :label="t('Tutorial.Next')"
              :icon="['fas', 'arrow-right']"
              background-color="var(--primary-color)"
              text-color="var(--text-with-main-color)"
              @click="startRecoveryPhraseConfirmation"
            />
          </FtFlexBox>
        </template>
        <template v-else-if="recoveryPhrasePrompt.step === 'custom'">
          <p>{{ t('Settings.Sync Settings.Privacy Passphrase Hint') }}</p>
          <FtInput
            ref="customPassphraseInput"
            class="customPassphraseInput"
            :label="t('Settings.Sync Settings.Privacy Passphrase')"
            :placeholder="t('Form Inputs.Encryption Passphrase Hint')"
            :show-action-button="false"
            :value="recoveryPhrasePrompt.customPassphrase"
            :invalid="recoveryPhrasePrompt.customPassphraseError !== ''"
            input-type="password"
            show-label
            @input="recoveryPhrasePrompt.customPassphrase = $event; recoveryPhrasePrompt.customPassphraseError = ''"
            @keydown.enter="useCustomPassphrase"
          />
          <p
            v-if="recoveryPhrasePrompt.customPassphraseError"
            class="error"
            role="alert"
          >
            {{ recoveryPhrasePrompt.customPassphraseError }}
          </p>
          <FtFlexBox class="actions">
            <FtButton
              :label="t('Settings.Sync Settings.Use Generated Phrase')"
              :icon="['fas', 'list-ol']"
              @click="recoveryPhrasePrompt.step = 'save'"
            />
            <FtButton
              :label="recoveryPhrasePromptAction"
              :icon="['fas', 'user-plus']"
              background-color="var(--primary-color)"
              text-color="var(--text-with-main-color)"
              :disabled="recoveryPhrasePrompt.customPassphrase === ''"
              @click="useCustomPassphrase"
            />
          </FtFlexBox>
        </template>
        <template v-else>
          <p>{{ t('Settings.Sync Settings.Confirm Recovery Phrase Description') }}</p>
          <div class="recoveryPhraseConfirmation">
            <FtInput
              v-for="(position, index) in recoveryPhrasePrompt.positions"
              :key="position"
              ref="recoveryPhraseInputs"
              :label="t('Settings.Sync Settings.Recovery Phrase Word', { number: position + 1 })"
              :show-action-button="false"
              :value="recoveryPhrasePrompt.answers[index]"
              :invalid="recoveryPhrasePrompt.mismatch"
              show-label
              @input="recoveryPhrasePrompt.answers[index] = $event; recoveryPhrasePrompt.mismatch = false"
              @keydown.enter="confirmRecoveryPhrase"
            />
          </div>
          <p
            v-if="recoveryPhrasePrompt.mismatch"
            class="error"
            role="alert"
          >
            {{ t('Settings.Sync Settings.Recovery Phrase Mismatch') }}
          </p>
          <FtFlexBox class="actions">
            <FtButton
              :label="t('Back')"
              :icon="['fas', 'arrow-left']"
              @click="recoveryPhrasePrompt.step = 'save'"
            />
            <FtButton
              :label="recoveryPhrasePromptAction"
              :icon="['fas', 'user-plus']"
              background-color="var(--primary-color)"
              text-color="var(--text-with-main-color)"
              :disabled="recoveryPhrasePrompt.answers.some(answer => answer.trim() === '')"
              @click="confirmRecoveryPhrase"
            />
          </FtFlexBox>
        </template>
      </FtPrompt>
      <FtPrompt
        v-if="showSharedTabsPrompt"
        :label="t('Settings.Sync Settings.Use Shared Tabs')"
        theme="readable-width"
        @click="showSharedTabsPrompt = false"
      >
        <p class="sharedTabsWarning">
          {{ t('Settings.Sync Settings.Shared Tabs Warning') }}
        </p>
        <FtFlexBox class="actions">
          <FtButton
            :label="t('Cancel')"
            :icon="['fas', 'xmark']"
            @click="showSharedTabsPrompt = false"
          />
          <FtButton
            :label="t('Settings.Sync Settings.Use Shared Tabs')"
            theme="destructive"
            :icon="['fas', 'layer-group']"
            @click="confirmSharedTabs"
          />
        </FtFlexBox>
      </FtPrompt>
      <FtPrompt
        v-if="dataLossWarning"
        :label="t('Settings.Sync Settings.Data Loss Confirmation')"
        theme="readable-width"
        fixed-layout
        @click="dismissDataLossWarning"
      >
        <div class="deleteAccountContent">
          <p class="deleteAccountWarning">
            {{ t('Settings.Sync Settings.Data Loss Warning', {
              deleted: dataLossWarning.deleted,
              previous: dataLossWarning.previous,
              collection: dataLossCollection,
            }) }}
          </p>
          <ul class="dataLossItems">
            <li
              v-for="item in dataLossWarning.items"
              :key="item.id"
            >
              <bdi>{{ item.name }}</bdi>
              <small v-if="item.name !== item.id">{{ item.id }}</small>
            </li>
          </ul>
        </div>
        <template #footer>
          <FtFlexBox class="actions">
            <FtButton
              :label="t('Settings.Sync Settings.Keep Deleted Items')"
              :icon="['fas', 'arrow-rotate-left']"
              @click="resolveDataLoss('keep')"
            />
            <FtButton
              :label="t('Settings.Sync Settings.Confirm Data Loss')"
              theme="destructive"
              :icon="['fas', 'trash']"
              @click="resolveDataLoss('delete')"
            />
            <FtButton
              :label="t('Cancel')"
              :icon="['fas', 'xmark']"
              @click="dismissDataLossWarning"
            />
          </FtFlexBox>
        </template>
      </FtPrompt>
      <FtPrompt
        v-if="showPasswordPrompt"
        :label="t('Settings.Sync Settings.Change Password')"
        theme="readable-width"
        :busy="accountActionBusy"
        @click="closePasswordPrompt"
      >
        <div class="deleteAccountContent passwordForm">
          <p>{{ t('Settings.Sync Settings.Change Password Warning') }}</p>
          <FtInput
            :icon="['fas', 'lock']"
            :label="t('Settings.Sync Settings.Current Password')"
            :placeholder="t('Form Inputs.Enter Password Hint')"
            :show-action-button="false"
            :value="currentPassword"
            :disabled="accountActionBusy"
            input-type="password"
            show-label
            @input="currentPassword = $event"
          />
          <FtInput
            :icon="['fas', 'lock']"
            :label="t('Settings.Sync Settings.New Password')"
            :placeholder="t('Form Inputs.Choose Password Hint')"
            :show-action-button="false"
            :value="newPassword"
            :disabled="accountActionBusy"
            input-type="password"
            show-label
            @input="newPassword = $event"
          />
          <FtInput
            :icon="['fas', 'lock']"
            :label="t('Settings.Sync Settings.Confirm New Password')"
            :placeholder="t('Form Inputs.Confirm Password Hint')"
            :show-action-button="false"
            :value="confirmedPassword"
            :disabled="accountActionBusy"
            input-type="password"
            show-label
            @input="confirmedPassword = $event"
            @keydown.enter="changePassword"
          />
          <p
            v-if="passwordPromptError"
            class="error"
            role="alert"
          >
            {{ passwordPromptError }}
          </p>
          <FtFlexBox class="actions">
            <FtButton
              :label="t('Settings.Sync Settings.Save New Password')"
              :icon="['fas', 'floppy-disk']"
              :disabled="accountActionBusy"
              @click="changePassword"
            />
            <FtButton
              :label="t('Cancel')"
              :icon="['fas', 'xmark']"
              :disabled="accountActionBusy"
              @click="closePasswordPrompt"
            />
          </FtFlexBox>
        </div>
      </FtPrompt>
      <FtPrompt
        v-if="accountToDelete"
        :label="t('Settings.Sync Settings.Delete Account Confirmation')"
        theme="readable-width"
        :busy="(busy || accountActionBusy) && oidcPending !== 'delete'"
        @click="closeDeleteAccountPrompt"
      >
        <div class="deleteAccountContent">
          <p class="deleteAccountWarning">
            {{ t('Settings.Sync Settings.Delete Account Warning') }}
          </p>
          <p
            v-if="oidcAccount"
            class="deleteAccountWarning"
            aria-live="polite"
          >
            {{ oidcPending === 'delete'
              ? t('Settings.Sync Settings.Continue in Browser')
              : t('Settings.Sync Settings.Delete Single Sign-On Account Hint') }}
          </p>
          <FtInput
            v-else
            :icon="['fas', 'lock']"
            :label="t('Settings.Password Dialog.Password')"
            :placeholder="t('Form Inputs.Enter Password Hint')"
            :show-action-button="false"
            :value="deleteAccountPassword"
            input-type="password"
            show-label
            @input="deleteAccountPassword = $event"
            @keydown.enter="deleteAccount"
          />
          <p
            v-if="deleteAccountError"
            class="error"
            role="alert"
          >
            {{ deleteAccountError }}
          </p>
          <FtFlexBox class="actions">
            <FtButton
              :label="t('Settings.Sync Settings.Confirm Delete Account')"
              theme="destructive"
              :icon="['fas', 'trash']"
              :disabled="accountActionBusy"
              @click="deleteAccount"
            />
            <FtButton
              :label="t('Cancel')"
              :icon="['fas', 'xmark']"
              :disabled="accountActionBusy && oidcPending !== 'delete'"
              @click="closeDeleteAccountPrompt()"
            />
          </FtFlexBox>
        </div>
      </FtPrompt>
    </template>
  </FtSettingsSection>
</template>

<script setup>
import { syncProgressLabel as getSyncProgressLabel } from '../../../helpers/syncProgressLabel'
import { computed, inject, nextTick, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../../FtButton/FtButton.vue'
import FtButtonGroup from '../../FtButtonGroup/FtButtonGroup.vue'
import FtFlexBox from '../../ft-flex-box/ft-flex-box.vue'
import FtIcon from '../../FtIcon/FtIcon.vue'
import FtInput from '../../FtInput/FtInput.vue'
import FtLoader from '../../FtLoader/FtLoader.vue'
import FtPrompt from '../../FtPrompt/FtPrompt.vue'
import FtSettingsRow from '../../FtSettingsRow/FtSettingsRow.vue'
import FtSettingSwitchRow from '../../FtSettingSwitchRow/FtSettingSwitchRow.vue'
import FtSettingsSection from '../../FtSettingsSection/FtSettingsSection.vue'
import FtTabs from '../../FtTabs/FtTabs.vue'
import FtToggleSwitch from '../../FtToggleSwitch/FtToggleSwitch.vue'
import SyncPairing from './SyncPairing.vue'
import SyncAccountManagement from './SyncAccountManagement.vue'
import SyncActivity from './SyncActivity.vue'
import { settingsSubpageKey } from '../../FtSettingsSubpage/settingsSubpage'

import store from '../../../store/index'
import { SyncServerClient, normalizeSyncServerUrl } from '../../../helpers/sync-server'
import {
  SyncServerCancelledError,
  SyncServerUnsupportedError,
  SYNC_SERVER_UPDATE_REQUIRED_MESSAGE,
  SYNC_SERVER_SESSION_EXPIRED_MESSAGE,
  expiredSyncSession,
  isSessionExpiredError,
  localizeSyncErrorMessage
} from '../../../helpers/sync-server-errors'
import { copyToClipboard, showToast } from '../../../helpers/utils'
import { formatDateTime } from '../../../helpers/dateFormat'
import {
  getCurrentSyncServerDeviceInfo,
  isValidSyncServerDeviceId,
  randomSyncServerDeviceId,
  resolveSyncServerDeviceName,
} from '../../../helpers/sync-server-sessions'
import { isSyncServerOidcUsername } from '../../../helpers/sync-server-oidc'
import {
  assertValidPrivacyPassphrase,
  generateRecoveryPhrase,
} from '../../../helpers/sync-server-recovery-phrase'

const { locale, t } = useI18n()
const dateFormat = computed(() => store.getters.getDateFormat)
const timeFormat = computed(() => store.getters.getTimeFormat)
const OPENTUBEX_SYNC_SERVER_URL = 'https://sync.opentubex.org'
const syncServerInstances = [
  OPENTUBEX_SYNC_SERVER_URL,
  'https://sync.libretube.dev'
]

const authModes = computed(() => [
  { id: 'login', label: t('Settings.Sync Settings.Log In'), icon: ['fas', 'right-to-bracket'] },
  { id: 'register', label: t('Settings.Sync Settings.Register'), icon: ['fas', 'user-plus'] },
])
const authFormId = useId()

const serverUrl = ref(store.getters.getSyncServerUrl)
/** @type {import('vue').Ref<'login' | 'register'>} */
const authMode = ref('login')
const username = ref(editableUsername())
const password = ref('')
const privacyPassphrase = ref('')
const recoveryPhrasePrompt = ref(null)
const recoveryPhraseInputs = useTemplateRef('recoveryPhraseInputs')
const customPassphraseInput = useTemplateRef('customPassphraseInput')
const serverPrivacySupported = ref(null)
const serverPairingSupported = ref(false)
const serverAccountSessionsSupported = ref(false)
const oidcLogin = ref(null)
const serverCheckStatus = ref('idle')
const serverCheckError = ref('')
const localError = ref('')
const authenticating = ref(false)
/** @type {import('vue').Ref<{ url: string, username: string, token: string } | null>} the account the prompt was opened for */
const accountToDelete = ref(null)
const showSharedTabsPrompt = ref(false)
let sharedTabsUpdateGeneration = 0
const deleteAccountPassword = ref('')
const deleteAccountError = ref('')
const accountActionBusy = ref(false)
const passwordLogin = ref(false)
const showPasswordPrompt = ref(false)
const currentPassword = ref('')
const newPassword = ref('')
const confirmedPassword = ref('')
const passwordPromptError = ref('')
const accountManagement = useTemplateRef('accountManagement')
const settingsWindow = inject(settingsSubpageKey, null)
// The store keeps the deletions a sync stopped at, including background syncs.
const dataLossWarning = computed(() => store.getters.getSyncServerPendingDeletion)
const dataLossCollectionLabels = {
  subscriptions: () => t('Subscriptions.Subscriptions'),
  playlists: () => t('Playlists'),
  playlistBookmarks: () => t('Settings.Sync Settings.Saved Playlists'),
  history: () => t('History.History'),
  profiles: () => t('Settings.Sync Settings.Profiles'),
  separateProfiles: () => t('Settings.Sync Settings.Profiles'),
}
// Nested lists show the name of their playlist or profile.
const dataLossCollection = computed(() => {
  const warning = dataLossWarning.value
  if (!warning) return ''
  return warning.scopeName ?? dataLossCollectionLabels[warning.collection]?.() ?? warning.collection
})

const savedUsername = computed(() => store.getters.getSyncServerUsername)
const oidcAccount = computed(() => isSyncServerOidcUsername(savedUsername.value))
const oidcPending = computed(() => store.getters.getSyncServerOidcPending)
const syncEnabled = computed(() => store.getters.getSyncServerEnabled)
const connected = computed(() => store.getters.getSyncServerToken !== '')
const syncServerToken = computed(() => store.getters.getSyncServerToken)
const currentDeviceId = computed(() => store.getters.getSyncServerDeviceId)
const currentDeviceName = computed(() => store.getters.getSyncServerDeviceName)
const privacyPolicyUrl = ref(null)
const serverCredentialsDisabled = computed(() => (
  authenticating.value ||
  (!connected.value && serverCheckStatus.value !== 'valid')
))
const accountCredentialsReady = computed(() => (
  username.value.trim() !== '' && password.value !== ''
))
const pairingActionDisabled = computed(() => (
  serverCredentialsDisabled.value
))
// Keeps the privacy hints while the server is checked, so they don't flicker.
const privacyMayBeSupported = computed(() => (
  serverPrivacySupported.value !== false && serverCheckStatus.value !== 'error'
))
const showPrivacyPassphrase = computed(() => (
  !connected.value && authMode.value === 'login' && privacyMayBeSupported.value
))
// The server ended this device's sign-in, which keeps its privacy key, so
// signing in to the same account again doesn't need the passphrase.
const expiredSession = computed(() => expiredSyncSession({
  syncServerToken: syncServerToken.value,
  syncServerExpiredSession: store.getters.getSyncServerExpiredSession,
}))
const savedKeyResumesLogin = computed(() => {
  const session = expiredSession.value
  if (!session || !privacyKey.value || !privacySalt.value) return false
  try {
    if (normalizeSyncServerUrl(serverUrl.value) !== session.serverUrl) return false
  } catch {
    return false
  }
  // Single sign-on accounts sign in without a username.
  return username.value.trim() === (isSyncServerOidcUsername(session.username) ? '' : session.username)
})
const privacyPassphraseMissing = computed(() => (
  serverPrivacySupported.value === true && privacyPassphrase.value === '' && !savedKeyResumesLogin.value
))
// Registering opens the recovery phrase dialog, which also offers a custom passphrase.
const authenticationActionsDisabled = computed(() => (
  serverCredentialsDisabled.value || !accountCredentialsReady.value
))
const loginDisabled = computed(() => (
  authenticationActionsDisabled.value || privacyPassphraseMissing.value
))
const oidcLoginDisabled = computed(() => (
  serverCredentialsDisabled.value || (authMode.value === 'login' && privacyPassphraseMissing.value)
))
// The server creates the account on its first single sign-on.
const oidcLabel = computed(() => {
  const provider = oidcLogin.value?.name
  if (authMode.value === 'register') {
    return provider
      ? t('Settings.Sync Settings.Register with Provider', { provider })
      : t('Settings.Sync Settings.Register with Single Sign-On')
  }
  return provider
    ? t('Settings.Sync Settings.Log In with Provider', { provider })
    : t('Settings.Sync Settings.Log In with Single Sign-On')
})
const recoveryPhrasePromptAction = computed(() => (
  recoveryPhrasePrompt.value?.mode === 'oidc' ? oidcLabel.value : t('Settings.Sync Settings.Register')
))
const status = computed(() => store.getters.getSyncServerStatus)
const busy = computed(() => status.value === 'syncing')
const syncProgress = computed(() => store.getters.getSyncServerProgress)
const syncProgressLabel = computed(() => getSyncProgressLabel(t, syncProgress.value?.stage))
const errorMessage = computed(() => {
  const message = localError.value || serverCheckError.value || store.getters.getSyncServerError ||
    // The error is not saved, so explain after a restart why sync is signed out.
    (expiredSession.value ? SYNC_SERVER_SESSION_EXPIRED_MESSAGE : '')
  return localizeSyncErrorMessage(message, t)
})
const autoSync = computed(() => store.getters.getSyncServerAutoSync)
// A sync that would delete many items paused automatic sync until they are reviewed.
const autoSyncPaused = computed(() => store.getters.getSyncServerResumeAutoSync)
const syncSubscriptionsEnabled = computed(() => store.getters.getSyncServerSyncSubscriptions)
const syncPlaylistsEnabled = computed(() => store.getters.getSyncServerSyncPlaylists)
const syncHistoryEnabled = computed(() => store.getters.getSyncServerSyncHistory)
const syncWatchStatsEnabled = computed(() => store.getters.getSyncServerSyncWatchStats)
const syncLiveRemindersEnabled = computed(() => store.getters.getSyncServerSyncLiveReminders)
const liveRemindersSupported = computed(() => store.getters.getSyncServerLiveRemindersSupported)
const syncNotificationsEnabled = computed(() => store.getters.getSyncServerSyncNotifications)
const notificationDismissalsSupported = computed(() => store.getters.getSyncServerNotificationDismissalsSupported)
const syncSearchHistoryEnabled = computed(() => store.getters.getSyncServerSyncSearchHistory)
const searchHistorySupported = computed(() => store.getters.getSyncServerSearchHistorySupported)
const rememberSearchHistory = computed(() => store.getters.getRememberSearchHistory)
const syncCommentPinsEnabled = computed(() => store.getters.getSyncServerSyncCommentPins)
const commentPinsSupported = computed(() => store.getters.getSyncServerCommentPinsSupported)
const watchStatsSupported = computed(() => store.getters.getSyncServerWatchStatsSupported)
const syncProfilesEnabled = computed(() => store.getters.getSyncServerSyncProfiles)
const syncSessionsEnabled = computed(() => store.getters.getSyncServerSyncSessions)
const sharedTabsEnabled = computed(() => store.getters.getSyncServerSharedTabs)
const syncSettingsEnabled = computed(() => store.getters.getSyncServerSyncSettings)
const historySupported = computed(() => store.getters.getSyncServerHistorySupported)
const privacyMode = computed(() => store.getters.getSyncServerPrivacyMode)
const privacyKey = computed(() => store.getters.getSyncServerPrivacyKey)
const privacySalt = computed(() => store.getters.getSyncServerPrivacySalt)
const pairingSupported = computed(() => {
  try {
    return serverPairingSupported.value && normalizeSyncServerUrl(serverUrl.value).startsWith('https://')
  } catch {
    return false
  }
})
// Without it, the pairing buttons are missing, so say why once the server answered.
const showPairingUnavailable = computed(() => (
  !pairingSupported.value &&
  serverCheckStatus.value === 'valid' &&
  serverPrivacySupported.value === true &&
  (connected.value ? privacyMode.value === 'enhanced' : authMode.value === 'login')
))
const accountSessionsSupported = computed(() => (
  serverAccountSessionsSupported.value &&
  privacyMode.value === 'enhanced' &&
  privacyKey.value !== ''
))
const settingsSupported = computed(() => privacyMode.value === 'enhanced')
const showSeparateProfilesUnsupported = computed(() => (
  store.getters.getSyncServerSeparateProfilesSupported === false &&
  store.getters.getProfileList.some(profile => profile.separate === true)
))
const sessionsSupported = computed(() => (
  process.env.IS_NATIVE && privacyMode.value === 'enhanced'
))
// `id` names the store action, `reason` the sync it schedules when turned on.
const syncCollections = computed(() => [
  { id: 'Subscriptions', reason: 'subscriptions', label: t('Subscriptions.Subscriptions'), icon: ['fas', 'subscriptions'], enabled: syncSubscriptionsEnabled.value },
  { id: 'Playlists', reason: 'playlists', label: t('Playlists'), icon: ['far', 'bookmark'], enabled: syncPlaylistsEnabled.value },
  { id: 'History', reason: 'history', label: t('History.History'), icon: ['fas', 'clock-rotate-left'], enabled: syncHistoryEnabled.value, unsupported: historySupported.value === false },
  { id: 'WatchStats', reason: 'watchStats', label: t('Settings.Sync Settings.Watch stats'), icon: ['fas', 'chart-line'], enabled: syncWatchStatsEnabled.value, unsupported: watchStatsSupported.value !== true },
  // Searches are sensitive, so they only sync when chosen, and never while they are not remembered.
  { id: 'SearchHistory', reason: 'searchHistory', label: t('Settings.Storage Settings.Search History'), icon: ['fas', 'magnifying-glass'], enabled: syncSearchHistoryEnabled.value, defaultEnabled: false, unsupported: searchHistorySupported.value !== true || !rememberSearchHistory.value },
  { id: 'CommentPins', reason: 'commentPins', label: t('Settings.Storage Settings.Comment Pins'), icon: ['fas', 'thumbtack'], enabled: syncCommentPinsEnabled.value, unsupported: commentPinsSupported.value !== true },
  sessionsSupported.value && { id: 'LiveReminders', reason: 'liveReminders', label: t('Home Page.Upcoming reminders'), icon: ['fas', 'calendar-days'], enabled: syncLiveRemindersEnabled.value, unsupported: !liveRemindersSupported.value },
  sessionsSupported.value && { id: 'Notifications', reason: 'notificationDismissals', label: t('Notification Center.Notifications'), icon: ['fas', 'bell-outline'], enabled: syncNotificationsEnabled.value, unsupported: !notificationDismissalsSupported.value },
  { id: 'Profiles', reason: 'profiles', label: t('Settings.Sync Settings.Profiles'), icon: ['fas', 'circle-user'], enabled: syncProfilesEnabled.value },
  sessionsSupported.value && { id: 'Sessions', reason: 'sessions', label: t('Settings.Sync Settings.Open Tabs'), icon: ['fas', 'horizontal-tabs'], enabled: syncSessionsEnabled.value },
  { id: 'Settings', reason: 'settings', label: t('Settings.Settings'), icon: ['fas', 'gear'], enabled: syncSettingsEnabled.value, unsupported: settingsSupported.value === false },
].filter(Boolean))
const lastSyncLabel = computed(() => {
  const timestamp = store.getters.getSyncServerLastSyncAt
  if (!timestamp) return ''
  return formatDateTime(
    timestamp,
    locale.value,
    dateFormat.value,
    { dateStyle: 'medium' },
    { timeStyle: 'medium' },
    timeFormat.value
  )
})

let serverCheckTimer = null
let serverCheckSequence = 0
let serverCheckClient = null

watch([serverUrl, connected, syncEnabled], ([value, isConnected, isEnabled], [previousValue, wasConnected] = []) => {
  clearTimeout(serverCheckTimer)
  serverCheckClient?.cancel()
  serverCheckClient = null
  const sequence = ++serverCheckSequence
  const disconnected = wasConnected && !isConnected && value === previousValue
  serverPrivacySupported.value = null
  serverPairingSupported.value = false
  serverAccountSessionsSupported.value = false
  oidcLogin.value = null
  privacyPolicyUrl.value = null
  serverCheckStatus.value = disconnected ? 'valid' : 'idle'
  serverCheckError.value = ''
  if (!isEnabled || !value.trim()) return
  ensureDeviceIdentity().catch(() => {})

  serverCheckTimer = setTimeout(async () => {
    if (!disconnected && !isConnected) serverCheckStatus.value = 'checking'
    let client
    try {
      client = serverCheckClient = new SyncServerClient(
        value,
        isConnected ? store.getters.getSyncServerToken : ''
      )
      const [capabilities, policyUrl, oidc] = await Promise.all([
        client.getCapabilities(),
        client.getPrivacyPolicyUrl(),
        // Only the login form offers OIDC. The browser cannot return to the web build.
        !isConnected && process.env.IS_NATIVE ? client.getOidcLogin() : null,
      ])
      if (sequence !== serverCheckSequence) return
      privacyPolicyUrl.value = policyUrl
      oidcLogin.value = oidc
      serverPrivacySupported.value = capabilities.encrypted_sync === 1
      serverPairingSupported.value = capabilities.key_pairing === 1
      serverAccountSessionsSupported.value = capabilities.encrypted_sync === 1 &&
        capabilities.account_sessions === 1
      serverCheckStatus.value = 'valid'
    } catch (error) {
      if (sequence !== serverCheckSequence) return
      if (isConnected && !(error instanceof SyncServerUnsupportedError)) return
      serverCheckStatus.value = 'error'
      serverCheckError.value = error instanceof SyncServerUnsupportedError
        ? SYNC_SERVER_UPDATE_REQUIRED_MESSAGE
        : t('Settings.Sync Settings.Server Unavailable')
    } finally {
      if (serverCheckClient === client) serverCheckClient = null
    }
  }, 400)
}, { immediate: true })

onBeforeUnmount(() => {
  clearTimeout(serverCheckTimer)
  serverCheckClient?.cancel()
})

async function saveServerUrl() {
  if (connected.value || !serverUrl.value.trim()) return

  try {
    const normalizedUrl = normalizeSyncServerUrl(serverUrl.value)
    serverUrl.value = normalizedUrl
    await store.dispatch('updateSyncServerUrl', normalizedUrl)
  } catch {
    serverCheckStatus.value = 'error'
    serverCheckError.value = t('Settings.Sync Settings.Server Unavailable')
  }
}

async function switchAuthMode(event) {
  authMode.value = {
    Home: 'login',
    End: 'register',
  }[event.key] ?? (authMode.value === 'login' ? 'register' : 'login')
  await nextTick()
  document.getElementById(`${authFormId}-${authMode.value}`)?.focus()
}

/** New accounts get a recovery phrase, or the custom passphrase chosen in its dialog. */
function needsRegistrationPassphrase() {
  if (serverPrivacySupported.value !== true) return false
  if (registrationPassphrase === '') return true
  try {
    // The password may have changed since the passphrase was chosen.
    assertValidPrivacyPassphrase(registrationPassphrase, password.value)
    return false
  } catch {
    registrationPassphrase = ''
    return true
  }
}

async function authenticate(mode) {
  if (busy.value || (mode === 'login' ? loginDisabled : authenticationActionsDisabled).value) return
  if (mode === 'register' && needsRegistrationPassphrase()) {
    openRecoveryPhrasePrompt('register')
    return
  }
  localError.value = ''
  authenticating.value = true
  try {
    const identity = await ensureDeviceIdentity()
    await store.dispatch('authenticateSyncServer', {
      mode,
      serverUrl: serverUrl.value,
      username: username.value,
      password: password.value,
      privacyPassphrase: mode === 'register' ? registrationPassphrase : privacyPassphrase.value,
      deviceId: identity.id,
      deviceName: identity.name,
      deviceSystemInfo: identity.systemInfo,
    })
    authenticated()
  } catch (error) {
    localError.value = error.message
  } finally {
    authenticating.value = false
  }
}

async function loginWithOidc() {
  if (busy.value || oidcLoginDisabled.value) return
  const registering = authMode.value === 'register'
  if (registering && needsRegistrationPassphrase()) {
    openRecoveryPhrasePrompt('oidc')
    return
  }
  localError.value = ''
  authenticating.value = true
  try {
    const identity = await ensureDeviceIdentity()
    await store.dispatch('loginSyncServerWithOidc', {
      serverUrl: serverUrl.value,
      privacyPassphrase: registering ? registrationPassphrase : privacyPassphrase.value,
      deviceId: identity.id,
      deviceName: identity.name,
      deviceSystemInfo: identity.systemInfo,
    })
    authenticated()
  } catch (error) {
    if (!(error instanceof SyncServerCancelledError)) localError.value = error.message
  } finally {
    authenticating.value = false
  }
}

const RECOVERY_PHRASE_CHECKED_WORDS = 3
// The passphrase last confirmed in the recovery phrase dialog, so retrying a
// failed registration doesn't ask again. Another account gets its own.
let registrationPassphrase = ''
watch([serverUrl, username], () => {
  registrationPassphrase = ''
})

/** @param {'register' | 'oidc'} mode */
function openRecoveryPhrasePrompt(mode) {
  recoveryPhrasePrompt.value = {
    mode,
    words: generateRecoveryPhrase().split(' '),
    /** @type {'save' | 'confirm' | 'custom'} */
    step: 'save',
    positions: [],
    answers: [],
    mismatch: false,
    customPassphrase: '',
    customPassphraseError: '',
  }
}

/** @param {string} passphrase */
function registerWithPassphrase(passphrase) {
  const { mode } = recoveryPhrasePrompt.value
  recoveryPhrasePrompt.value = null
  registrationPassphrase = passphrase
  if (mode === 'oidc') loginWithOidc()
  else authenticate('register')
}

async function showCustomPassphrase() {
  recoveryPhrasePrompt.value.step = 'custom'
  await nextTick()
  customPassphraseInput.value?.focus()
}

function useCustomPassphrase() {
  const prompt = recoveryPhrasePrompt.value
  if (prompt.customPassphrase === '') return
  try {
    assertValidPrivacyPassphrase(prompt.customPassphrase, password.value)
  } catch (error) {
    prompt.customPassphraseError = localizeSyncErrorMessage(error.message, t)
    return
  }
  registerWithPassphrase(prompt.customPassphrase)
}

function copyRecoveryPhrase() {
  copyToClipboard(recoveryPhrasePrompt.value.words.join(' '), {
    messageOnSuccess: t('Settings.Sync Settings.Recovery Phrase Copied'),
    sensitive: true,
  })
}

/** Asks for a few random words, so the phrase must have been saved, not just seen. */
async function startRecoveryPhraseConfirmation() {
  const prompt = recoveryPhrasePrompt.value
  const positions = new Set()
  while (positions.size < RECOVERY_PHRASE_CHECKED_WORDS) {
    positions.add(Math.floor(Math.random() * prompt.words.length))
  }
  prompt.positions = [...positions].sort((a, b) => a - b)
  prompt.answers = prompt.positions.map(() => '')
  prompt.mismatch = false
  prompt.step = 'confirm'
  await nextTick()
  recoveryPhraseInputs.value?.[0]?.focus()
}

function confirmRecoveryPhrase() {
  const prompt = recoveryPhrasePrompt.value
  if (prompt.answers.some(answer => answer.trim() === '')) return
  if (!prompt.positions.every((position, index) => (
    prompt.answers[index].trim().toLowerCase() === prompt.words[position]
  ))) {
    prompt.mismatch = true
    return
  }
  registerWithPassphrase(prompt.words.join(' '))
}

function clearCredentials() {
  serverUrl.value = store.getters.getSyncServerUrl
  username.value = editableUsername()
  password.value = ''
  privacyPassphrase.value = ''
  registrationPassphrase = ''
  recoveryPhrasePrompt.value = null
  // Disconnecting later leads back to logging in.
  authMode.value = 'login'
}

// Another window can sign in too, to another server than the one typed here,
// which must not get the new account's token.
watch(connected, (isConnected) => {
  if (isConnected) clearCredentials()
})

function authenticated() {
  showToast({ message: t('Settings.Sync Settings.Sync completed'), icon: ['fas', 'arrows-rotate'] })
}

/** OIDC accounts keep an internal username that users cannot type. */
function editableUsername() {
  const value = store.getters.getSyncServerUsername
  return isSyncServerOidcUsername(value) ? '' : value
}

async function ensureDeviceIdentity() {
  let id = store.getters.getSyncServerDeviceId
  if (!isValidSyncServerDeviceId(id)) {
    id = randomSyncServerDeviceId()
    await store.dispatch('updateSyncServerDeviceId', id)
  }

  const { name: systemName, ...systemInfo } = await getCurrentSyncServerDeviceInfo()
  const fallbackName = t('Settings.Sync Settings.This Device')
  const name = resolveSyncServerDeviceName(
    store.getters.getSyncServerDeviceName,
    systemName,
    fallbackName
  )
  if (name !== store.getters.getSyncServerDeviceName) {
    await store.dispatch('updateSyncServerDeviceName', name)
  }
  return { id, name, systemInfo }
}

async function syncNow() {
  if (busy.value) return
  localError.value = ''
  try {
    const result = await store.dispatch('syncWithSyncServer', { notifyDataLoss: false })
    if (result !== null) {
      showToast({ message: t('Settings.Sync Settings.Sync completed'), icon: ['fas', 'arrows-rotate'] })
    }
  } catch (error) {
    // The review prompt shows deletions the sync stopped at.
    if (!store.getters.getSyncServerPendingDeletion) localError.value = error.message
  }
}

function pairingCompleted(result) {
  const message = result === 'approved'
    ? t('Settings.Sync Settings.Pairing Approved')
    : t('Settings.Sync Settings.Pairing Completed')
  showToast({
    message,
    icon: ['fas', 'key'],
  })
}

/** @param {'delete' | 'keep'} choice */
async function resolveDataLoss(choice) {
  if (busy.value) return
  localError.value = ''
  try {
    const result = await store.dispatch('resolveSyncServerDeletion', choice)
    if (result !== null) {
      showToast({ message: t('Settings.Sync Settings.Sync completed'), icon: ['fas', 'arrows-rotate'] })
    }
  } catch (error) {
    if (!store.getters.getSyncServerPendingDeletion) localError.value = error.message
  }
}

function dismissDataLossWarning() {
  // A closed settings window hides the review until it opens again.
  if (settingsWindow && !settingsWindow.isActive.value) return
  store.dispatch('dismissSyncServerDeletion')
}

/** @param {{ token: string, account: { url: string, username: string } }} [ended] the session that ended, see `disconnectSyncServer` */
async function disconnect(ended) {
  // A session that ended disconnects also while a sync runs, which it cancels.
  if (!ended && (busy.value || accountActionBusy.value)) return
  localError.value = ''
  await store.dispatch('disconnectSyncServer', ended)
}

function setAutoSync(enabled) {
  store.dispatch('setSyncServerAutoSync', enabled)
}

/**
 * These settings stay on this device and sync nothing by themselves, and live
 * sync only downloads on changes, so turning one on syncs its data right away.
 * @param {string} collection
 * @param {string} reason
 * @param {boolean} enabled
 */
async function setCollectionSync(collection, reason, enabled) {
  await store.dispatch(`updateSyncServerSync${collection}`, enabled)
  if (enabled) store.dispatch('scheduleSyncServer', reason)
}

async function setSharedTabs(enabled) {
  if (enabled) {
    showSharedTabsPrompt.value = true
    return
  }
  const generation = ++sharedTabsUpdateGeneration
  await store.dispatch('updateSyncServerSharedTabs', false)
  if (generation !== sharedTabsUpdateGeneration) return
  store.dispatch('scheduleSyncServer', 'sessions')
}

async function confirmSharedTabs() {
  if (busy.value) return
  const generation = ++sharedTabsUpdateGeneration
  await store.dispatch('updateSyncServerSharedTabs', true)
  if (generation !== sharedTabsUpdateGeneration) return
  showSharedTabsPrompt.value = false
  store.dispatch('scheduleSyncServer', 'sessions')
}

function setSyncEnabled(enabled) {
  localError.value = ''
  store.dispatch('setSyncServerEnabled', enabled)
}

// These prompts confirm an action for one account with its password. When
// another window signs in to a different account, they must not reach it.
watch([() => store.getters.getSyncServerUrl, savedUsername], () => {
  closeDeleteAccountPrompt(null)
  resetPasswordPrompt()
})

function openDeleteAccountPrompt() {
  deleteAccountError.value = ''
  accountToDelete.value = { url: store.getters.getSyncServerUrl, username: savedUsername.value, token: syncServerToken.value }
}

function closeDeleteAccountPrompt(value) {
  // The user may give up on the provider, so a deletion waiting for the
  // browser can always be cancelled.
  if (oidcPending.value === 'delete') {
    store.dispatch('cancelSyncServerOidc')
  } else if ((busy.value || accountActionBusy.value) && value !== null) {
    return
  }
  accountToDelete.value = null
  deleteAccountPassword.value = ''
  deleteAccountError.value = ''
}

async function deleteAccount() {
  if (busy.value || accountActionBusy.value) return
  deleteAccountError.value = ''
  if (oidcAccount.value) {
    await deleteOidcAccount()
    return
  }
  if (!deleteAccountPassword.value) {
    deleteAccountError.value = t('Settings.Sync Settings.Password Required')
    return
  }

  accountActionBusy.value = true
  let deleted = false
  try {
    deleted = await store.dispatch('deleteSyncServerAccount', {
      password: deleteAccountPassword.value,
      account: accountToDelete.value,
    }) !== null
    if (!deleted) deleteAccountError.value = t('Settings.Sync Settings.Deletion Interrupted')
  } catch (error) {
    deleteAccountError.value = localizeSyncErrorMessage(error.message, t)
  } finally {
    accountActionBusy.value = false
  }
  if (deleted) {
    closeDeleteAccountPrompt()
    showToast({ message: t('Settings.Sync Settings.Account Deleted'), icon: ['fas', 'trash'] })
  }
}

async function deleteOidcAccount() {
  accountActionBusy.value = true
  let deleted = false
  // The session the deletion uses
  const token = syncServerToken.value
  try {
    deleted = await store.dispatch('deleteSyncServerOidcAccount', accountToDelete.value) !== null
    if (!deleted) deleteAccountError.value = t('Settings.Sync Settings.Deletion Interrupted')
  } catch (error) {
    if (isSessionExpiredError(error)) {
      await store.dispatch('expireSyncServerSession', token)
    } else if (!(error instanceof SyncServerCancelledError)) {
      deleteAccountError.value = localizeSyncErrorMessage(error.message, t)
    }
  } finally {
    accountActionBusy.value = false
  }
  if (deleted) {
    closeDeleteAccountPrompt()
    showToast({ message: t('Settings.Sync Settings.Account Deleted'), icon: ['fas', 'trash'] })
  }
}

function openPasswordPrompt() {
  passwordPromptError.value = ''
  showPasswordPrompt.value = true
}

function closePasswordPrompt(value) {
  if (accountActionBusy.value && value !== null) return
  resetPasswordPrompt()
}

function resetPasswordPrompt() {
  showPasswordPrompt.value = false
  passwordPromptError.value = ''
  currentPassword.value = ''
  newPassword.value = ''
  confirmedPassword.value = ''
}

async function changePassword() {
  if (busy.value || accountActionBusy.value) return
  passwordPromptError.value = ''
  if (!currentPassword.value || !newPassword.value || !confirmedPassword.value) {
    passwordPromptError.value = t('Settings.Sync Settings.All Password Fields Required')
    return
  }
  if (newPassword.value.length < 8) {
    passwordPromptError.value = t('Settings.Sync Settings.New Password Too Short')
    return
  }
  if (newPassword.value !== confirmedPassword.value) {
    passwordPromptError.value = t('Settings.Sync Settings.New Passwords Do Not Match')
    return
  }

  accountActionBusy.value = true
  const client = new SyncServerClient(serverUrl.value, syncServerToken.value)
  try {
    const response = await client.changePassword(currentPassword.value, newPassword.value)
    if (!response || typeof response.jwt !== 'string' || !response.jwt) throw new Error()
    if (!await store.dispatch('replaceSyncServerPasswordToken', {
      serverUrl: client.serverUrl,
      previousToken: client.token,
      token: response.jwt,
    })) {
      resetPasswordPrompt()
      showToast({ message: t('Settings.Sync Settings.Account Changed Elsewhere'), icon: ['fas', 'circle-exclamation'] })
      return
    }
    resetPasswordPrompt()
    showToast({
      message: t('Settings.Sync Settings.Password Changed'),
      icon: ['fas', 'key'],
    })
    await accountManagement.value?.loadSessions(response.jwt)
  } catch (error) {
    if (isSessionExpiredError(error)) {
      await store.dispatch('expireSyncServerSession', client.token)
      return
    }
    passwordPromptError.value = localizeSyncErrorMessage(error?.message || t('Settings.Sync Settings.Account Management Failed'), t)
  } finally {
    client.cancel()
    accountActionBusy.value = false
  }
}
</script>

<style scoped src="./SyncSettings.css" />
