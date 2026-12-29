// @ts-check
// Test-only API of the core, which only builds with TVOS_CORE_TESTING=1: the
// connected device's side of pairing, so the harness can pair two cores
// through a local sync server, and profiles and a held data scope action for
// tests of profile switches.

import store from '../renderer/store/index'
import { getCurrentSyncServerDeviceInfo, encryptSyncServerDeviceInfo, randomSyncServerDeviceId } from '../renderer/helpers/sync-server-sessions'
import {
  bindPairingRequestToAccount,
  encryptPairingKey,
  pairingSessionMatchesRequest,
  parsePairingQrPayload,
  randomPairingVerificationCode,
} from '../renderer/helpers/sync-server-pairing'
import { PRIVACY_KEY_FORMAT } from '../renderer/helpers/sync-server-privacy'
import { SyncServerClient } from '../renderer/helpers/sync-server'
import { scopedActions } from '../renderer/helpers/dataScopeActions'

/**
 * Creates an account and uploads this core's library to it.
 * @param {{ serverUrl: string, username: string, password: string }} input
 */
export async function register({ serverUrl, username, password }) {
  await store.dispatch('setSyncServerEnabled', true)
  const deviceId = randomSyncServerDeviceId()
  await store.dispatch('updateSyncServerDeviceId', deviceId)
  const { name, ...deviceSystemInfo } = await getCurrentSyncServerDeviceInfo()
  await store.dispatch('authenticateSyncServer', {
    mode: 'register',
    serverUrl,
    username,
    password,
    privacyPassphrase: `${password} passphrase`,
    deviceId,
    deviceName: name || 'Harness',
    deviceSystemInfo,
  })
  await store.dispatch('syncWithSyncServer', { notifyDataLoss: false })
}

/**
 * Approves the pairing code another device shows, like "Pair another device".
 * @param {{ code: string }} input
 * @returns {Promise<{ verificationCode: string }>}
 */
export async function approvePairing({ code }) {
  const getters = store.getters
  const request = parsePairingQrPayload(code)
  const client = new SyncServerClient(getters.getSyncServerUrl, getters.getSyncServerToken)
  const encryptedDeviceInfo = await encryptSyncServerDeviceInfo(
    { name: request.recipientDeviceName, platform: '', architecture: '', release: '' },
    getters.getSyncServerPrivacyKey,
    request.recipientDeviceId
  )
  const claim = await client.claimPairingSession(request, encryptedDeviceInfo)
  const bound = bindPairingRequestToAccount(request, claim.session.account_id)
  if (!pairingSessionMatchesRequest(claim.session, bound)) throw new Error('The pairing request changed')
  const verificationCode = randomPairingVerificationCode()
  const encryptedPayload = await encryptPairingKey(bound, getters.getSyncServerDeviceId, {
    username: getters.getSyncServerUsername,
    token: claim.jwt,
    key: getters.getSyncServerPrivacyKey,
    salt: getters.getSyncServerPrivacySalt,
    version: PRIVACY_KEY_FORMAT,
    verificationCode,
  })
  await client.approvePairingSession(bound.sessionId, getters.getSyncServerDeviceId, encryptedPayload)
  return { verificationCode }
}

/**
 * Changes a setting, like sync from another device.
 * @param {{ name: string, value: unknown }} input the name as in the store's `update` action
 */
export async function updateSetting({ name, value }) {
  await store.dispatch(`update${name}`, value)
}

/**
 * Creates a profile that keeps its own history and playlists, or one that shares them.
 * @param {{ name: string, separate: boolean }} input
 * @returns {Promise<string>} its ID
 */
export async function createProfile({ name, separate }) {
  const known = new Set(store.getters.getProfileList.map((/** @type {any} */ profile) => profile._id))
  await store.dispatch('createProfile', { name, bgColor: '#000000', textColor: '#FFFFFF', subscriptions: [], ...(separate ? { separate: true } : {}) })
  return store.getters.getProfileList.find((/** @type {any} */ profile) => !known.has(profile._id))._id
}

/** @type {(() => void) | null} */
let releaseHeldAction = null
const heldActions = scopedActions({
  hold: () => new Promise(resolve => { releaseHeldAction = () => resolve(undefined) }),
})

/** Starts a data scope action, such as a slow write, that runs until {@link releaseScopedAction}. */
export function holdScopedAction() {
  heldActions.hold({ commit() {} })
}

export function releaseScopedAction() {
  releaseHeldAction?.()
  releaseHeldAction = null
}
