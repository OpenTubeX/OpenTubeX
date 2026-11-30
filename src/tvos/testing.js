// @ts-check
// Test-only API of the core, which only builds with TVOS_CORE_TESTING=1: the
// connected device's side of pairing, so the harness can pair two cores
// through a local sync server.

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
