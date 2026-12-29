// @ts-check
// The devices that are signed in to the synced account, like SyncAccountManagement.vue.
import { shallowRef } from 'vue'
import { formatMediumDateTime } from '../../renderer/helpers/dateFormat.js'
import { SyncServerClient } from '../../renderer/helpers/sync-server'
import { isSessionExpiredError } from '../../renderer/helpers/sync-server-errors.js'
import { isValidSyncServerDeviceName } from '../../renderer/helpers/sync-server-protocol.js'
import {
  decryptSyncServerDeviceInfo, encryptSyncServerDeviceInfo, getCurrentSyncServerDeviceInfo, getSyncServerDeviceIcon,
  isValidSyncServerDeviceId, orderSyncServerAccountSessions,
} from '../../renderer/helpers/sync-server-sessions.js'
import { getRelativeTimeFromDate } from '../../renderer/helpers/utils'
import store from '../../renderer/store/index'
import { iconName, locale, t, toastDone } from './settingsText.js'

const PLATFORM_NAMES = /** @type {Record<string, string>} */ ({
  android: 'Android', darwin: 'macOS', freebsd: 'FreeBSD', ios: 'iOS', linux: 'Linux', openbsd: 'OpenBSD', web: 'Web', win32: 'Windows',
})

/** Stays the same after a password change, unlike the token. */
const currentAccount = () => `${store.getters.getSyncServerUrl}\n${store.getters.getSyncServerUsername}`

/** The devices of the account that they were loaded for. Accounts of single sign-on have no password to change. */
const loadedDevices = shallowRef({ account: '', sessions: /** @type {any[]} */ ([]), hasPassword: false })

const sessions = () => loadedDevices.value.account === currentAccount() ? loadedDevices.value.sessions : []

/**
 * How far each unfinished revocation that deletes tabs got, so that trying again goes on there.
 * @type {Map<string, { account: string, session: any, tabsDeleted: boolean, revoked: boolean }>}
 */
const revocations = new Map()

const createClient = () => new SyncServerClient(store.getters.getSyncServerUrl, store.getters.getSyncServerToken)

/** @param {any} info */
function systemName({ platform, release, architecture }) {
  const name = PLATFORM_NAMES[platform] || platform
  return [name && `${name}${release ? ` ${release}` : ''}`, architecture].filter(Boolean).join(' · ')
}

/** @param {number} time */
const dateText = time => formatMediumDateTime(time, locale(), store.getters.getDateFormat, store.getters.getTimeFormat, 'medium')

/** @param {any} session @param {any[]} others */
const hasOtherLogins = (session, others) => others.some(other => other.id !== session.id && other.device_id === session.device_id)

/** @param {any} session */
function isValidSession(session) {
  return typeof session?.id === 'string' && isValidSyncServerDeviceId(session.device_id) && typeof session.current === 'boolean' &&
    ['created_at', 'last_active_at', 'expires_at'].every(field => Number.isSafeInteger(session[field]) && session[field] > 0)
}

/**
 * Turns a failure into its message, after signing out an ended session.
 * Expiry keeps the account, so signing in again resumes it.
 * @param {any} error
 * @param {string} token
 */
async function describeFailure(error, token) {
  if (isSessionExpiredError(error) && token === store.getters.getSyncServerToken) await store.dispatch('expireSyncServerSession', token)
  return error?.message || t('Settings.Sync Settings.Account Management Failed')
}

/**
 * Reads the name that a device encrypted, and updates this device's.
 * @param {any} client
 * @param {any} session
 * @param {any} system
 */
async function readDevice(client, session, system) {
  const { getSyncServerPrivacyKey: key, getSyncServerDeviceId: deviceId, getSyncServerDeviceName: deviceName } = store.getters
  if (session.current && session.device_id !== deviceId) await store.dispatch('updateSyncServerDeviceId', session.device_id)
  /** @type {any} */
  let info = null
  if (session.encrypted_device_info) {
    info = await decryptSyncServerDeviceInfo(session.encrypted_device_info, key, session.device_id).catch(() => null)
  }
  const outdated = session.current && deviceName && (info === null ||
    info.platform !== system.platform || info.architecture !== system.architecture || info.release !== system.release)
  if (outdated) {
    info = { name: info && isValidSyncServerDeviceName(info.name) ? info.name : deviceName, ...system }
    session.encrypted_device_info = await encryptSyncServerDeviceInfo(info, key, session.device_id)
    await client.updateAccountSession(session.id, session.encrypted_device_info)
  }
  return { ...session, known: info !== null, info: info ?? { name: t('Settings.Sync Settings.Unknown Device'), platform: '', architecture: '', release: '' } }
}

async function loadSessions() {
  const client = createClient()
  const account = currentAccount()
  const isCurrent = () => client.token === store.getters.getSyncServerToken && account === currentAccount()
  try {
    const response = await client.getAccountSessions()
    if (!Array.isArray(response?.sessions) || !response.sessions.every(isValidSession)) throw new Error(t('Settings.Sync Settings.Account Management Failed'))
    const { name: _, ...system } = /** @type {any} */ (await getCurrentSyncServerDeviceInfo())
    // Reading the devices saves the ID of this one, which another account must not get.
    if (!isCurrent()) return
    const loaded = /** @type {any[]} */ (orderSyncServerAccountSessions(await Promise.all(
      response.sessions.map((/** @type {any} */ session) => readDevice(client, session, system)))))
    if (!isCurrent()) return
    // The server no longer lists a device whose tabs are still to be deleted, which only its entry offers.
    // Not an earlier login of this device, as revoking that one signs out the current one.
    const unfinished = [...revocations.values()].filter(({ account: owner, session }) => (
      owner === account && !session.current && !loaded.some(({ id }) => id === session.id)
    )).map(({ session }) => session)
    loadedDevices.value = { account, sessions: [...loaded, ...unfinished], hasPassword: response.password_login === true }
    // The names that lists of other devices' tabs show.
    store.commit('setSyncServerDevices', Object.fromEntries(loaded.filter(({ known }) => known)
      .map(session => [session.device_id, { name: session.info.name, platform: session.info.platform }])))
  } catch (error) {
    throw new Error(await describeFailure(error, client.token), { cause: error })
  } finally {
    client.cancel()
  }
}

export const settingSyncDeviceSlices = {
  'settings.syncDevices': () => ({
    hasPassword: loadedDevices.value.account === currentAccount() && loadedDevices.value.hasPassword,
    devices: sessions().map(session => ({
      id: session.id,
      name: session.info.name,
      icon: iconName(getSyncServerDeviceIcon(session.info.platform)),
      system: systemName(session.info),
      isCurrent: session.current,
      signedIn: dateText(session.created_at),
      lastActive: getRelativeTimeFromDate(session.last_active_at, true, true),
      expires: dateText(session.expires_at),
      // Its synced tabs go with its last login.
      losesTabs: !hasOtherLogins(session, sessions()),
    })),
  }),
}

export const settingSyncDevicesApi = {
  'settings.loadSyncDevices': loadSessions,
  /** @param {{ id: string, name: string }} input */
  'settings.renameSyncDevice': async ({ id, name: text }) => {
    const session = sessions().find(candidate => candidate.id === id)
    const name = text.trim()
    if (!session) return
    if (name === '') throw new Error(t('Settings.Sync Settings.Device Name Required'))
    if (!isValidSyncServerDeviceName(name)) throw new Error(t('Settings.Sync Settings.Device Name Invalid'))
    const client = createClient()
    const account = currentAccount()
    try {
      const info = await encryptSyncServerDeviceInfo({ ...session.info, name }, store.getters.getSyncServerPrivacyKey, session.device_id)
      await client.updateAccountSession(id, info)
      // Another account can be signed in by now, which keeps its own name for this device.
      if (session.current && account === currentAccount()) await store.dispatch('updateSyncServerDeviceName', name)
      toastDone(t('Settings.Sync Settings.Device Renamed'), 'pen-to-square')
    } catch (error) {
      throw new Error(await describeFailure(error, client.token), { cause: error })
    } finally {
      client.cancel()
    }
    await loadSessions()
  },
  /**
   * Signs a device out and deletes its synced tabs with its last login. The
   * order keeps the tabs from coming back and lets a failed attempt go on.
   * Resolves to `losesTabs` when the user has to confirm that first, as its
   * other logins ended meanwhile.
   * @param {{ id: string, deletesTabs: boolean }} input
   */
  'settings.revokeSyncDevice': async ({ id, deletesTabs: confirmed }) => {
    const session = sessions().find(candidate => candidate.id === id)
    if (!session) return null
    const progress = revocations.get(id) ?? { account: currentAccount(), session, tabsDeleted: false, revoked: false }
    const client = createClient()
    // The account whose session this revokes, see `disconnectSyncServer`.
    const account = { url: store.getters.getSyncServerUrl, username: store.getters.getSyncServerUsername }
    const disconnect = () => store.dispatch('disconnectSyncServer', { token: client.token, account, revoked: true })
    /** Resolves to whether to go on: another account may be signed in by now. */
    const deleteTabs = async () => {
      const result = await store.dispatch('deleteSyncServerDeviceSessions', {
        syncDeviceId: session.device_id, accountSessionId: session.id, expectedToken: client.token,
      })
      if (result === true) progress.tabsDeleted = true
      return Boolean(result)
    }
    try {
      const response = await client.getAccountSessions()
      if (!Array.isArray(response?.sessions)) throw new Error(t('Settings.Sync Settings.Account Management Failed'))
      const isActive = response.sessions.some((/** @type {any} */ other) => other.id === id)
      const deletesTabs = !hasOtherLogins(session, response.sessions)
      if (deletesTabs && !confirmed) return 'losesTabs'
      if (deletesTabs) revocations.set(id, progress)
      // Cleans up while this login can still try again, also when it ends itself.
      if (deletesTabs && (isActive || session.current) && !progress.revoked && !await deleteTabs()) return null
      if (isActive && !progress.revoked) await client.revokeAccountSession(id)
      progress.revoked = true
      // The device may have uploaded tabs until its login ended. Also finishes
      // when the revocation succeeded but its response was lost.
      if (deletesTabs && !session.current && !await deleteTabs()) return null
      revocations.delete(id)
      toastDone(t('Settings.Sync Settings.Session Revoked'), 'trash')
      if (session.current) await disconnect()
    } catch (error) {
      // The server already ended this device's session, so it disconnects as asked.
      if (session.current && isSessionExpiredError(error)) {
        revocations.delete(id)
        await disconnect()
        return null
      }
      const message = await describeFailure(error, client.token)
      throw new Error(progress.revoked
        ? `${t('Settings.Sync Settings.Session Revoked')}: ${message}`
        : progress.tabsDeleted ? t('Settings.Sync Settings.Revoke Session Partial Failure') : message, { cause: error })
    } finally {
      client.cancel()
    }
    if (!session.current) await loadSessions()
    return null
  },
}
