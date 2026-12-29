// @ts-check
// Signing in to a sync server and what a synced account offers, like
// SyncSettings.vue. Pairing and the list of devices have files of their own.
import { formatMediumDateTime } from '../../renderer/helpers/dateFormat.js'
import { normalizeSyncServerUrl, SyncServerClient } from '../../renderer/helpers/sync-server'
import {
  expiredSyncSession, isSessionExpiredError, localizeSyncErrorMessage, SYNC_SERVER_SESSION_EXPIRED_MESSAGE,
  SYNC_SERVER_UPDATE_REQUIRED_MESSAGE, SyncServerCancelledError, SyncServerUnsupportedError,
} from '../../renderer/helpers/sync-server-errors.js'
import { isSyncServerOidcUsername } from '../../renderer/helpers/sync-server-oidc.js'
import { assertValidPrivacyPassphrase, generateRecoveryPhrase } from '../../renderer/helpers/sync-server-recovery-phrase.js'
import { ensureSyncServerDeviceIdentity } from '../../renderer/helpers/sync-server-sessions.js'
import { syncProgressLabel } from '../../renderer/helpers/syncProgressLabel.js'
import store from '../../renderer/store/index'
import { saveSetting } from './settingsSave.js'
import { errorText, locale, t, toastDone, toastError } from './settingsText.js'

/** @type {any} */
const getters = store.getters

const DELETION_NAMES = /** @type {Record<string, () => string>} */ ({
  subscriptions: () => t('Subscriptions.Subscriptions'),
  playlists: () => t('Playlists'),
  playlistBookmarks: () => t('Settings.Sync Settings.Saved Playlists'),
  history: () => t('History.History'),
  profiles: () => t('Settings.Sync Settings.Profiles'),
  separateProfiles: () => t('Settings.Sync Settings.Profiles'),
})

/** The server ended this device's sign-in, which keeps its key, so the same account needs no passphrase. */
const expiredSession = () => expiredSyncSession({
  syncServerToken: getters.getSyncServerToken, syncServerExpiredSession: getters.getSyncServerExpiredSession,
})

/** @param {unknown} error */
const syncError = error => localizeSyncErrorMessage(errorText(error), t)

/** @type {{ url: string, username: string, token: string } | null} */
let accountToDelete = null

function toastSynced() {
  toastDone(t('Settings.Sync Settings.Sync completed'), 'arrows-rotate')
}

export const settingSyncSlices = {
  'settings.sync': () => {
    const username = getters.getSyncServerUsername
    const usesOidc = isSyncServerOidcUsername(username)
    const expired = expiredSession()
    const progress = getters.getSyncServerProgress
    const deletion = getters.getSyncServerPendingDeletion
    const error = getters.getSyncServerError || (expired ? SYNC_SERVER_SESSION_EXPIRED_MESSAGE : '')
    return {
      enabled: getters.getSyncServerEnabled,
      connected: getters.getSyncServerToken !== '',
      serverUrl: getters.getSyncServerUrl,
      // Single sign-on accounts keep an internal name that users neither know nor type.
      username: usesOidc ? '' : username,
      usesOidc,
      // Tells accounts apart, also those of single sign-on.
      account: username,
      oidcPending: getters.getSyncServerOidcPending ?? null,
      // The account whose saved key makes the passphrase unnecessary.
      resumable: expired && getters.getSyncServerPrivacyKey && getters.getSyncServerPrivacySalt
        ? { serverUrl: expired.serverUrl, username: isSyncServerOidcUsername(expired.username) ? '' : expired.username }
        : null,
      busy: getters.getSyncServerStatus === 'syncing',
      progress: progress ? { label: syncProgressLabel(t, progress.stage), percentage: progress.percentage } : null,
      error: error ? localizeSyncErrorMessage(error, t) : '',
      isPrivate: getters.getSyncServerPrivacyMode === 'enhanced',
      isLegacy: getters.getSyncServerPrivacyMode === 'legacy',
      canPair: Boolean(getters.getSyncServerPrivacyKey && getters.getSyncServerPrivacySalt && getters.getSyncServerDeviceId),
      paused: getters.getSyncServerResumeAutoSync === true,
      lastSync: getters.getSyncServerLastSyncAt
        ? formatMediumDateTime(getters.getSyncServerLastSyncAt, locale(), getters.getDateFormat, getters.getTimeFormat, 'medium')
        : '',
      lacksHistory: getters.getSyncServerHistorySupported === false,
      lacksSeparateProfiles: getters.getSyncServerSeparateProfilesSupported === false &&
        getters.getProfileList.some((/** @type {any} */ profile) => profile.separate === true),
      hasActivity: getters.getSyncServerLiveSupported === true,
      deletion: deletion && {
        deleted: deletion.deleted,
        previous: deletion.previous,
        // Nested lists show the name of their playlist or profile.
        collection: deletion.scopeName ?? DELETION_NAMES[deletion.collection]?.() ?? deletion.collection,
        items: deletion.items.slice(0, 200),
      },
    }
  },
}

export const settingSyncApi = {
  /**
   * Asks a server what it offers.
   * @param {{ url: string }} input
   * @param {{ signal: AbortSignal }} context
   */
  'settings.checkSyncServer': async ({ url }, { signal }) => {
    ensureSyncServerDeviceIdentity(store, t).catch(() => {})
    // The token is only for the server of the account, which the field can still differ from.
    const connected = getters.getSyncServerToken !== '' && normalizeSyncServerUrl(url) === normalizeSyncServerUrl(getters.getSyncServerUrl)
    const client = new SyncServerClient(url, connected ? getters.getSyncServerToken : '')
    signal.addEventListener('abort', () => client.cancel(), { once: true })
    try {
      const [capabilities, policyUrl, oidc] = await Promise.all([
        client.getCapabilities(), client.getPrivacyPolicyUrl(), connected ? null : client.getOidcLogin(),
      ])
      return {
        url: normalizeSyncServerUrl(url),
        isPrivate: capabilities.encrypted_sync === 1,
        pairs: capabilities.key_pairing === 1 && normalizeSyncServerUrl(url).startsWith('https://'),
        hasSessions: capabilities.encrypted_sync === 1 && capabilities.account_sessions === 1,
        policyUrl: policyUrl ?? null,
        oidc: oidc ? { name: oidc.name ?? '' } : null,
      }
    } catch (/** @type {any} */ error) {
      throw new Error(error instanceof SyncServerUnsupportedError
        ? localizeSyncErrorMessage(SYNC_SERVER_UPDATE_REQUIRED_MESSAGE, t)
        : error.cause?.code === 'LOCAL_ACCESS_DENIED'
          ? error.message
          : t('Settings.Sync Settings.Server Unavailable'), { cause: error })
    }
  },
  /** Saves a complete address, and leaves others to the field that has it. @param {{ url: string }} input */
  'settings.saveSyncServer': async ({ url }) => {
    if (getters.getSyncServerToken !== '') return
    let address
    try {
      address = normalizeSyncServerUrl(url)
    } catch (error) {
      throw new Error(t('Settings.Sync Settings.Server Unavailable'), { cause: error })
    }
    await saveSetting('syncServerUrl', address)
  },
  /** @param {{ mode: 'login' | 'register', serverUrl: string, username: string, password: string, passphrase: string }} input */
  'settings.signInToSync': async ({ mode, serverUrl, username, password, passphrase }) => {
    try {
      const { id, name, systemInfo } = await ensureSyncServerDeviceIdentity(store, t)
      await store.dispatch('authenticateSyncServer', {
        mode, serverUrl, username, password, privacyPassphrase: passphrase, deviceId: id, deviceName: name, deviceSystemInfo: systemInfo,
      })
      toastSynced()
    } catch (error) {
      throw new Error(syncError(error), { cause: error })
    }
  },
  /** Signs in on a page of the server's provider. Resolves to false when the user gave up. @param {{ serverUrl: string, passphrase: string }} input */
  'settings.signInToSyncWithBrowser': async ({ serverUrl, passphrase }) => {
    try {
      const { id, name, systemInfo } = await ensureSyncServerDeviceIdentity(store, t)
      await store.dispatch('loginSyncServerWithOidc', {
        serverUrl, privacyPassphrase: passphrase, deviceId: id, deviceName: name, deviceSystemInfo: systemInfo,
      })
      toastSynced()
      return true
    } catch (error) {
      if (error instanceof SyncServerCancelledError) return false
      throw new Error(syncError(error), { cause: error })
    }
  },
  'settings.cancelSyncBrowser': () => store.dispatch('cancelSyncServerOidc'),
  /** Twelve words that a new account's data is encrypted with. */
  'settings.recoveryPhrase': () => generateRecoveryPhrase().split(' '),
  /** Fails with the reason why a passphrase is too weak. @param {{ passphrase: string, password: string }} input */
  'settings.checkSyncPassphrase': ({ passphrase, password }) => {
    try {
      assertValidPrivacyPassphrase(passphrase, password)
    } catch (error) {
      throw new Error(syncError(error), { cause: error })
    }
  },
  'settings.syncNow': async () => {
    try {
      if (await store.dispatch('syncWithSyncServer', { notifyDataLoss: false }) !== null) toastSynced()
    } catch (error) {
      // The app shows deletions that the sync stopped at.
      if (!getters.getSyncServerPendingDeletion) throw new Error(syncError(error), { cause: error })
    }
  },
  /** @param {{ choice: 'keep' | 'delete' }} input */
  'settings.resolveSyncDeletion': async ({ choice }) => {
    try {
      if (await store.dispatch('resolveSyncServerDeletion', choice) !== null) toastSynced()
    } catch (error) {
      if (!getters.getSyncServerPendingDeletion) throw new Error(syncError(error), { cause: error })
    }
  },
  'settings.dismissSyncDeletion': () => store.dispatch('dismissSyncServerDeletion'),
  'settings.disconnectSync': () => store.dispatch('disconnectSyncServer'),
  /** Signs the other devices out. Resolves to false when this device has another account by now. @param {{ current: string, next: string }} input */
  'settings.changeSyncPassword': async ({ current, next }) => {
    const client = new SyncServerClient(getters.getSyncServerUrl, getters.getSyncServerToken)
    try {
      const response = await client.changePassword(current, next)
      if (typeof response?.jwt !== 'string' || !response.jwt) throw new Error(t('Settings.Sync Settings.Account Management Failed'))
      const saved = await store.dispatch('replaceSyncServerPasswordToken', { serverUrl: client.serverUrl, previousToken: client.token, token: response.jwt })
      if (!saved) {
        toastError(t('Settings.Sync Settings.Account Changed Elsewhere'))
        return false
      }
      toastDone(t('Settings.Sync Settings.Password Changed'), 'key')
      return true
    } catch (error) {
      if (isSessionExpiredError(error)) await store.dispatch('expireSyncServerSession', client.token)
      throw new Error(localizeSyncErrorMessage(errorText(error) || t('Settings.Sync Settings.Account Management Failed'), t), { cause: error })
    } finally {
      client.cancel()
    }
  },
  /** Remembers the account that the user is asked about, as another one can be signed in by the time they answer. */
  'settings.askToDeleteSyncAccount': () => {
    accountToDelete = { url: getters.getSyncServerUrl, username: getters.getSyncServerUsername, token: getters.getSyncServerToken }
  },
  /** Resolves to false when the user gave up in the browser. @param {{ password: string }} input unused by single sign-on accounts */
  'settings.deleteSyncAccount': async ({ password }) => {
    const token = getters.getSyncServerToken
    const usesOidc = isSyncServerOidcUsername(getters.getSyncServerUsername)
    let result
    try {
      // The core restarted since.
      if (accountToDelete === null) throw new Error(t('Settings.Sync Settings.Account Changed Elsewhere'))
      result = await (usesOidc
        ? store.dispatch('deleteSyncServerOidcAccount', accountToDelete)
        : store.dispatch('deleteSyncServerAccount', { password, account: accountToDelete }))
    } catch (error) {
      if (usesOidc && error instanceof SyncServerCancelledError) return false
      // Signing in with a password fails like this for a wrong one too.
      if (usesOidc && isSessionExpiredError(error)) await store.dispatch('expireSyncServerSession', token)
      throw new Error(syncError(error), { cause: error })
    }
    // Whether the server deleted it is unknown, so the account stays signed in here.
    if (result === null) throw new Error(t('Settings.Sync Settings.Deletion Interrupted'))
    toastDone(t('Settings.Sync Settings.Account Deleted'), 'trash')
    return true
  },
}
