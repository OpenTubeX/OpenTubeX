// @ts-check
// The sync part of the Apple TV app's core API. Typing on a TV is slow, so the
// app joins an account by pairing: it shows a code that a connected device
// scans, like "Pair With Existing Device" in the sync settings
// (src/renderer/components/Settings/Sync/SyncPairing.vue).

import store from '../renderer/store/index'
import i18n from '../renderer/i18n/index'
import {
  bindPairingRequestToAccount,
  createPairingQrPayload,
  createPairingRecipient,
  createPairingRequest,
  decryptPairingKey,
  pairingSessionMatchesRequest,
} from '../renderer/helpers/sync-server-pairing'
import { decryptLegacySyncDocument, decryptSyncDocument, syncCollectionContext } from '../renderer/helpers/sync-server-privacy'
import { SyncServerClient, normalizeSyncServerUrl } from '../renderer/helpers/sync-server'
import {
  getCurrentSyncServerDeviceInfo,
  isValidSyncServerDeviceId,
  randomSyncServerDeviceId,
  resolveSyncServerDeviceName,
} from '../renderer/helpers/sync-server-sessions'

/** @param {string} key */
// eslint-disable-next-line @intlify/vue-i18n/no-dynamic-keys
const t = key => i18n.global.t(key)

export function status() {
  const getters = store.getters
  return {
    configured: Boolean(getters.getSyncServerEnabled && getters.getSyncServerToken),
    serverUrl: getters.getSyncServerUrl || undefined,
    username: getters.getSyncServerUsername || undefined,
    state: getters.getSyncServerStatus ?? 'idle',
    lastSync: getters.getSyncServerLastSyncAt || undefined,
    error: getters.getSyncServerError || undefined,
  }
}

/** Syncs now, as the Sync Now button does. */
export async function syncNow() {
  await store.dispatch('syncWithSyncServer', { notifyDataLoss: false })
  return status()
}

export async function disconnect() {
  cancelPairing()
  // A confirmation that already saves the account finishes first, so that the
  // disconnect is what stays.
  await confirming?.catch(() => {})
  await store.dispatch('disconnectSyncServer')
  return status()
}

async function ensureDeviceIdentity() {
  let id = store.getters.getSyncServerDeviceId
  if (!isValidSyncServerDeviceId(id)) {
    id = randomSyncServerDeviceId()
    await store.dispatch('updateSyncServerDeviceId', id)
  }
  const { name: systemName } = await getCurrentSyncServerDeviceInfo()
  const name = resolveSyncServerDeviceName(store.getters.getSyncServerDeviceName, systemName, t('Settings.Sync Settings.This Device'))
  if (name !== store.getters.getSyncServerDeviceName) await store.dispatch('updateSyncServerDeviceName', name)
  return { id, name }
}

/**
 * @typedef {object} Receiver
 * @property {SyncServerClient} client
 * @property {any} recipient
 * @property {any} request
 * @property {any} [transfer] the key the connected device sent, once verified
 * @property {ReturnType<typeof setTimeout>} [timer]
 */

/** @type {Receiver | null} */
let receiver = null
// Counts the pairings started and cancelled, so that a pairing that was still
// starting when it was cancelled does not show its code.
let attempt = 0
/** @type {Promise<void> | null} the confirmation that saves the account */
let confirming = null
/** @type {{ stage: string, error?: string, verificationCode?: string, expiresAt?: number }} */
let pairingState = { stage: 'idle' }

/** @type {(name: string, data: unknown) => void} */
let emit = () => {}

/** @param {(name: string, data: unknown) => void} emitter */
export function setEmitter(emitter) {
  emit = emitter
}

/** @param {typeof pairingState} state */
function setPairingState(state) {
  pairingState = state
  emit('pairingChanged', state)
}

export function pairing() {
  return pairingState
}

/**
 * Shows a code for a connected device to scan, and waits for its approval.
 * @param {{ serverUrl?: string }} input
 * @returns {Promise<{ url: string, expiresAt: number }>}
 */
export async function startPairing({ serverUrl }) {
  cancelPairing()
  const current = attempt
  const origin = normalizeSyncServerUrl(serverUrl || store.getters.getSyncServerUrl)
  // Pairing transfers the privacy key, which needs an encrypted connection.
  if (!origin.startsWith('https://')) throw new Error(t('Settings.Sync Settings.Pairing Unsupported'))
  if (origin !== store.getters.getSyncServerUrl) await store.dispatch('updateSyncServerUrl', origin)
  if (!store.getters.getSyncServerEnabled) await store.dispatch('setSyncServerEnabled', true)
  const device = await ensureDeviceIdentity()

  const client = new SyncServerClient(origin)
  try {
    const capabilities = await client.getCapabilities()
    if (capabilities.key_pairing !== 1 || capabilities.encrypted_sync !== 1) {
      throw new Error(t('Settings.Sync Settings.Pairing Unsupported'))
    }
    const recipient = await createPairingRecipient(device.name, device.id, null)
    const session = await client.createPairingSession(recipient)
    const request = createPairingRequest(recipient, origin)
    if (!pairingSessionMatchesRequest(session, request)) throw new Error(t('Settings.Sync Settings.Pairing Failed'))
    if (attempt !== current) {
      await client.cancelPairingSession(request.sessionId, recipient.recipientToken).catch(() => {})
      throw new Error(t('Settings.Sync Settings.Pairing Failed'))
    }
    const active = { client, recipient, request }
    receiver = active
    setPairingState({ stage: 'waiting', expiresAt: session.expires_at })
    schedulePoll(active)
    return { url: createPairingQrPayload(recipient, origin), expiresAt: session.expires_at }
  } catch (error) {
    client.cancel()
    throw error
  }
}

/** @param {Receiver} active */
function schedulePoll(active) {
  active.timer = setTimeout(() => {
    poll(active).catch(error => {
      if (receiver !== active) return
      releaseReceiver(active)
      setPairingState({ stage: 'error', error: error?.message || t('Settings.Sync Settings.Pairing Failed') })
    })
  }, 2000)
}

/** @param {Receiver} active */
async function poll(active) {
  if (receiver !== active) return
  const session = await active.client.getPairingSession(active.request.sessionId, active.recipient.recipientToken)
  if (receiver !== active) return
  const boundRequest = session.account_id === null ? active.request : bindPairingRequestToAccount(active.request, session.account_id)
  if (!pairingSessionMatchesRequest(session, boundRequest, session.approved === true)) {
    throw new Error(t('Settings.Sync Settings.Pairing Request Changed'))
  }
  if (!session.approved) {
    schedulePoll(active)
    return
  }
  setPairingState({ stage: 'finishing' })
  const transfer = await active.client.consumePairingSession(active.request.sessionId, active.recipient.recipientToken)
  const privacy = await decryptPairingKey(boundRequest, transfer.approving_device_id, active.recipient.recipientKey, transfer.encrypted_payload)
  const verificationClient = new SyncServerClient(boundRequest.origin, privacy.token)
  try {
    await verifyPrivacyKey(verificationClient, privacy.key)
  } finally {
    verificationClient.cancel()
  }
  if (receiver !== active) return
  active.request = boundRequest
  active.transfer = privacy
  // The user compares this code with the one the connected device shows.
  setPairingState({ stage: 'confirm', verificationCode: privacy.verificationCode })
}

/**
 * @param {SyncServerClient} client
 * @param {string} privacyKey
 */
async function verifyPrivacyKey(client, privacyKey) {
  const manifest = await client.getEncryptedSyncManifest()
  const firstCollection = manifest.collections[0]?.collection
  if (firstCollection) {
    const collection = await client.getEncryptedSyncCollection(firstCollection, 0)
    if (!collection.payload) throw new Error(t('Settings.Sync Settings.Pairing Verification Unavailable'))
    await decryptSyncDocument(collection.payload, privacyKey, syncCollectionContext(firstCollection))
    return
  }
  if (manifest.legacy_encrypted_data) {
    const legacy = await client.getLegacyEncryptedSync()
    if (legacy.payload) {
      await decryptLegacySyncDocument(legacy.payload, privacyKey)
      return
    }
  }
  throw new Error(t('Settings.Sync Settings.Pairing Verification Unavailable'))
}

/** Completes pairing once the user confirmed that both devices show the same code. */
export async function confirmPairing() {
  const active = receiver
  if (!active?.transfer || pairingState.stage !== 'confirm') throw new Error(t('Settings.Sync Settings.Pairing Failed'))
  setPairingState({ stage: 'finishing' })
  const saving = saveAccount(active)
  confirming = saving
  try {
    await saving
  } catch (error) {
    // A pairing that was cancelled in the meantime keeps the state of the next one.
    if (receiver === active) {
      releaseReceiver(active)
      setPairingState({ stage: 'error', error: error?.message || t('Settings.Sync Settings.Pairing Failed') })
    }
    throw error
  } finally {
    if (confirming === saving) confirming = null
  }
  if (receiver === active) {
    releaseReceiver(active)
    setPairingState({ stage: 'done' })
    store.dispatch('syncWithSyncServer').catch(error => console.error(error))
  }
  return status()
}

/** @param {Receiver} active */
async function saveAccount(active) {
  const privacy = active.transfer
  const { name, ...deviceSystemInfo } = await getCurrentSyncServerDeviceInfo()
  if (receiver !== active) throw new Error(t('Settings.Sync Settings.Pairing Failed'))
  await store.dispatch('completeSyncServerPairing', {
    serverUrl: active.request.origin,
    username: privacy.username,
    token: privacy.token,
    privacyKey: privacy.key,
    privacySalt: privacy.salt,
    deviceId: active.recipient.recipientDeviceId,
    deviceName: active.recipient.recipientDeviceName,
    deviceSystemInfo,
  })
}

/** @param {Receiver} active */
function releaseReceiver(active) {
  if (receiver !== active) return
  clearTimeout(active.timer)
  active.client.cancel()
  receiver = null
}

export function cancelPairing() {
  attempt++
  const active = receiver
  if (active) {
    clearTimeout(active.timer)
    receiver = null
    // A session the connected device has not used yet ends at once.
    const cancelled = active.transfer
      ? Promise.resolve()
      : active.client.cancelPairingSession(active.request.sessionId, active.recipient.recipientToken).catch(() => {})
    cancelled.finally(() => active.client.cancel())
  }
  if (pairingState.stage !== 'idle') setPairingState({ stage: 'idle' })
}
