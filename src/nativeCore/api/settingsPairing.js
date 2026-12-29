// @ts-check
// Adds a device to an encrypted sync account, like SyncPairing.vue. The new
// device registers a key with the server, and a connected one encrypts the
// account's key for it. The codes that both sides compare prove that the
// server did not exchange the keys.
import QRCode from 'qrcode'
import { shallowRef } from 'vue'
import { formatTime } from '../../renderer/helpers/dateFormat.js'
import { normalizeSyncServerUrl, SyncServerClient } from '../../renderer/helpers/sync-server'
import { localizeSyncErrorMessage } from '../../renderer/helpers/sync-server-errors.js'
import { isSyncServerOidcUsername } from '../../renderer/helpers/sync-server-oidc.js'
import {
  bindPairingRequestToAccount, createPairingInvite, createPairingInvitePayload, createPairingQrPayload, createPairingRecipient,
  createPairingRequest, decryptPairingKey, encryptPairingKey, pairingComparisonCode, pairingRequestFromInviteSession,
  pairingSessionMatchesRequest, parsePairingInvitePayload, parsePairingQrPayload, randomPairingVerificationCode, syncServerTokenAccountId,
} from '../../renderer/helpers/sync-server-pairing.js'
import { PRIVACY_KEY_FORMAT, verifyPairedPrivacyKey } from '../../renderer/helpers/sync-server-privacy.js'
import { encryptSyncServerDeviceInfo, getCurrentSyncServerDeviceInfo } from '../../renderer/helpers/sync-server-sessions.js'
import store from '../../renderer/store/index'
import { errorText, locale, t, toastDone } from './settingsText.js'

// Invites stay valid longer than the server's two-minute session because the
// device being added still has to open its settings and scan the code.
const INVITE_TTL_MS = 5 * 60 * 1000
const POLL_INTERVAL_MS = 2000

/**
 * @typedef {object} PairingState what the interface shows
 * @property {'receive' | 'approve'} role
 * @property {'switchServer' | 'creating' | 'waiting' | 'finishing' | 'confirm' | 'inviting' | 'invite' | 'approving' | 'approved' | 'done' | 'error'} stage
 * @property {string} [error]
 * @property {string} [serverUrl] the other server that a code belongs to
 * @property {{ size: number, modules: string }} [qr] the dark modules of a QR code as ones, row by row
 * @property {string} [code] the text of the QR code
 * @property {string} [expires]
 * @property {string} [comparisonCode] shown on both devices before anything is shared
 * @property {string} [verificationCode] shown on both devices after the key arrived
 * @property {{ origin: string, username: string, deviceName: string }} [request]
 * @property {boolean} [canRetry] whether a failed approval can go on where it stopped
 */

const state = shallowRef(/** @type {PairingState | null} */ (null))

/** @type {any} what the open dialog works on: clients, keys and timers */
let session = null

/** @param {any} active */
const isOpen = active => session === active

/** @param {any} active @param {Omit<PairingState, 'role'>} next */
function show(active, next) {
  if (isOpen(active)) state.value = { role: active.role, ...next }
}

/** @param {any} active @param {unknown} error */
function fail(active, error) {
  if (!isOpen(active)) return
  console.error('Pairing failed', error)
  clearTimeout(active.timer)
  show(active, { stage: 'error', error: localizeSyncErrorMessage(errorText(error) || t('Settings.Sync Settings.Pairing Failed'), t), serverUrl: active.otherServer, canRetry: Boolean(active.approval) })
}

/** @param {number} time */
const expiryText = time => formatTime(time, locale(), store.getters.getTimeFormat, { timeStyle: 'medium' })

/** @param {string} text */
function qrModules(text) {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' })
  return { size: modules.size, modules: Array.from(modules.data, module => module ? '1' : '0').join('') }
}

const requestChanged = () => new Error(t('Settings.Sync Settings.Pairing Request Changed'))

/** Ends what the dialog started, also on the server. */
function closeSession() {
  const active = session
  session = null
  state.value = null
  if (!active) return
  clearTimeout(active.timer)
  const { client, cancelOnServer } = active
  if (!client) return
  if (cancelOnServer) {
    // Expiry and a cancellation from elsewhere leave the session unusable too.
    cancelOnServer().catch(() => {}).finally(() => client.cancel())
  } else {
    client.cancel()
  }
}

// --- This device joins an account

/**
 * Registers this device's key. Without an invite, it shows a code for a
 * connected device to scan. With one, it joins that device's session, whose
 * server replaces the configured one only once pairing completes.
 * @param {{ origin: string, name: string, invite: any }} input
 */
async function startReceiving({ origin, name, invite }) {
  closeSession()
  const client = new SyncServerClient(origin)
  const active = /** @type {any} */ ({ role: 'receive', client, invite, cancelOnServer: null })
  session = active
  show(active, { stage: 'creating' })
  try {
    const capabilities = await client.getCapabilities()
    if (capabilities.key_pairing !== 1 || capabilities.encrypted_sync !== 1) throw new Error(t('Settings.Sync Settings.Pairing Unsupported'))
    const recipient = await createPairingRecipient(name, store.getters.getSyncServerDeviceId, invite)
    const created = await client.createPairingSession(recipient).catch((/** @type {any} */ error) => {
      // Another device already used this invite.
      throw invite && error?.status === 409 ? new Error(t('Settings.Sync Settings.Pairing Request Changed'), { cause: error }) : error
    })
    active.cancelOnServer = () => client.cancelPairingSession(recipient.sessionId, recipient.recipientToken)
    if (!isOpen(active)) {
      active.cancelOnServer().catch(() => {}).finally(() => client.cancel())
      return
    }
    const request = createPairingRequest(recipient, origin)
    if (!pairingSessionMatchesRequest(created, request)) throw requestChanged()
    Object.assign(active, { recipient, request })
    const expires = expiryText(created.expires_at)
    if (invite) {
      active.comparisonCode = await pairingComparisonCode(request)
      show(active, { stage: 'waiting', expires, comparisonCode: active.comparisonCode })
    } else {
      const code = createPairingQrPayload(recipient, origin)
      show(active, { stage: 'waiting', expires, code, qr: qrModules(code) })
    }
    pollReceiver(active)
  } catch (error) {
    fail(active, error)
  }
}

/** @param {any} active */
function pollReceiver(active) {
  active.timer = setTimeout(async () => {
    if (!isOpen(active)) return
    try {
      const { client, recipient, invite } = active
      const found = await client.getPairingSession(recipient.sessionId, recipient.recipientToken)
      if (!isOpen(active)) return
      // Only the inviting account may claim a session created from its invite.
      if (invite && found.account_id !== null && found.account_id !== invite.accountId) throw requestChanged()
      const request = found.account_id === null ? active.request : bindPairingRequestToAccount(active.request, found.account_id)
      if (!pairingSessionMatchesRequest(found, request, found.approved === true)) throw requestChanged()
      if (!found.approved) {
        pollReceiver(active)
        return
      }
      show(active, { stage: 'finishing' })
      const transfer = await client.consumePairingSession(recipient.sessionId, recipient.recipientToken)
      active.cancelOnServer = null
      if (!isOpen(active)) return
      const account = await decryptPairingKey(request, transfer.approving_device_id, recipient.recipientKey, transfer.encrypted_payload)
      const verifying = new SyncServerClient(request.origin, account.token)
      try {
        await verifyPairedPrivacyKey(verifying, account.key, t('Settings.Sync Settings.Pairing Verification Unavailable'))
      } finally {
        verifying.cancel()
      }
      if (!isOpen(active)) return
      Object.assign(active, { request, account })
      if (active.comparisonCode) {
        // The user already compared this code before approving on the connected device.
        if (account.verificationCode !== active.comparisonCode) throw requestChanged()
        await finishReceiving(active)
        return
      }
      show(active, { stage: 'confirm', verificationCode: account.verificationCode })
    } catch (error) {
      fail(active, error)
    }
  }, POLL_INTERVAL_MS)
}

/** Saves the account that the connected device passed on. @param {any} active */
async function finishReceiving(active) {
  show(active, { stage: 'finishing' })
  try {
    const { request, account, recipient } = active
    const { name: _name, ...deviceSystemInfo } = /** @type {any} */ (await getCurrentSyncServerDeviceInfo())
    if (!isOpen(active)) return
    await store.dispatch('completeSyncServerPairing', {
      serverUrl: request.origin,
      username: account.username,
      token: account.token,
      privacyKey: account.key,
      privacySalt: account.salt,
      deviceId: recipient.recipientDeviceId,
      deviceName: recipient.recipientDeviceName,
      deviceSystemInfo,
    })
    show(active, { stage: 'done' })
    toastDone(t('Settings.Sync Settings.Pairing Completed'), 'key')
    // The settings show a failed sync. Pairing succeeded, as the key was verified and saved.
    store.dispatch('syncWithSyncServer').catch(() => {})
  } catch (error) {
    fail(active, error)
  }
}

// --- This device adds another one

/** @param {any} active @param {any} request @param {string} [comparisonCode] */
function askToApprove(active, request, comparisonCode) {
  Object.assign(active, { request, comparisonCode })
  const username = store.getters.getSyncServerUsername
  show(active, {
    stage: 'confirm',
    comparisonCode,
    request: {
      origin: request.origin,
      username: isSyncServerOidcUsername(username) ? '' : username,
      deviceName: request.recipientDeviceName,
    },
  })
}

/** @param {any} active */
function pollInvite(active) {
  active.timer = setTimeout(async () => {
    if (!isOpen(active)) return
    try {
      const found = await active.client.getPairingSession(active.invite.sessionId, active.invite.recipientToken)
        .catch((/** @type {any} */ error) => {
          // The device being added has not registered its key yet.
          if (error?.status !== 404) throw error
          return null
        })
      if (!isOpen(active)) return
      if (!found) {
        if (Date.now() >= active.expiresAt) throw requestChanged()
        pollInvite(active)
        return
      }
      let request
      try {
        request = pairingRequestFromInviteSession(active.invite, found)
      } catch (error) {
        throw new Error(t('Settings.Sync Settings.Pairing Request Changed'), { cause: error })
      }
      askToApprove(active, request, await pairingComparisonCode(request))
    } catch (error) {
      fail(active, error)
    }
  }, POLL_INTERVAL_MS)
}

/** @type {Promise<Worker | object> | null} */
let qrEngine = null

export const settingPairingSlices = {
  'settings.pairing': () => state.value,
}

export const settingPairingApi = {
  /**
   * Starts to join an account, or asks first when the invite is for another server.
   * @param {{ serverUrl: string, deviceName: string, invite?: string }} input
   */
  'settings.receivePairing': async ({ serverUrl, deviceName, invite: inviteText }) => {
    const name = deviceName.trim()
    if (name === '') throw new Error(t('Settings.Sync Settings.Device Name Required'))
    if (inviteText === undefined) return startReceiving({ origin: normalizeSyncServerUrl(serverUrl), name, invite: null })
    // An invite that can't be used stays with the field that has it.
    const invite = parsePairingInvitePayload(inviteText.trim())
    let configuredOrigin = ''
    try {
      configuredOrigin = normalizeSyncServerUrl(serverUrl)
    } catch {
      // The server field can be empty or incomplete, which matches no invite.
    }
    const input = { origin: invite.origin, name, invite }
    if (invite.origin === configuredOrigin) return startReceiving(input)
    closeSession()
    session = { role: 'receive', otherInvite: input }
    show(session, { stage: 'switchServer', serverUrl: invite.origin })
  },
  /** The user knows the other server that the invite is for. */
  'settings.switchPairingServer': async () => {
    if (session?.otherInvite) await startReceiving(session.otherInvite)
  },
  /** The user saw the same code on both devices. */
  'settings.confirmPairing': async () => {
    if (session?.account) await finishReceiving(session)
  },
  /** Reads the code of the device to add, from its QR code or typed. @param {{ code: string }} input */
  'settings.readPairingCode': ({ code }) => {
    closeSession()
    const active = /** @type {any} */ ({ role: 'approve' })
    session = active
    try {
      const request = parsePairingQrPayload(code.trim())
      if (request.origin !== normalizeSyncServerUrl(store.getters.getSyncServerUrl)) {
        active.otherServer = request.origin
        throw new Error(t('Settings.Sync Settings.Pairing Server Mismatch'))
      }
      askToApprove(active, request)
    } catch (error) {
      fail(active, error)
    }
  },
  /** Shows a code that lets a device join this one's session, for devices whose code can't be scanned. */
  'settings.showPairingInvite': () => {
    closeSession()
    const active = /** @type {any} */ ({ role: 'approve' })
    session = active
    try {
      const invite = createPairingInvite(normalizeSyncServerUrl(store.getters.getSyncServerUrl), syncServerTokenAccountId(store.getters.getSyncServerToken))
      const client = new SyncServerClient(store.getters.getSyncServerUrl)
      const code = createPairingInvitePayload(invite)
      Object.assign(active, {
        invite,
        client,
        expiresAt: Date.now() + INVITE_TTL_MS,
        // Deletes a session registered under this invite, so that it can't be approved later.
        cancelOnServer: () => client.cancelPairingSession(invite.sessionId, invite.recipientToken),
      })
      show(active, { stage: 'invite', code, qr: qrModules(code), expires: expiryText(active.expiresAt) })
      pollInvite(active)
    } catch (error) {
      fail(active, error)
    }
  },
  /** Passes the account on. Trying again after an error goes on with the same approval. */
  'settings.approvePairing': async () => {
    const active = session
    if (active?.role !== 'approve' || !active.request) return
    show(active, { stage: 'approving' })
    const client = new SyncServerClient(store.getters.getSyncServerUrl, store.getters.getSyncServerToken)
    const { getSyncServerPrivacyKey: key, getSyncServerPrivacySalt: salt, getSyncServerDeviceId: deviceId, getSyncServerUsername: username } = store.getters
    try {
      if (!active.approval) {
        const deviceInfo = await encryptSyncServerDeviceInfo(
          { name: active.request.recipientDeviceName, platform: '', architecture: '', release: '' }, key, active.request.recipientDeviceId)
        const claim = await client.claimPairingSession(active.request, deviceInfo)
        if (!isOpen(active)) return
        const request = bindPairingRequestToAccount(active.request, claim.session.account_id)
        if (!pairingSessionMatchesRequest(claim.session, request)) throw requestChanged()
        const verificationCode = active.comparisonCode || randomPairingVerificationCode()
        active.approval = {
          request,
          verificationCode,
          payload: await encryptPairingKey(request, deviceId, {
            username: username.trim(), token: claim.jwt, key, salt, version: PRIVACY_KEY_FORMAT, verificationCode,
          }),
        }
      }
      if (!isOpen(active)) return
      const { request, verificationCode, payload } = active.approval
      await client.approvePairingSession(request.sessionId, deviceId, payload)
      active.cancelOnServer = null
      show(active, { stage: 'approved', verificationCode, comparisonCode: active.comparisonCode })
      if (isOpen(active)) toastDone(t('Settings.Sync Settings.Pairing Approved'), 'key')
    } catch (error) {
      fail(active, error)
    } finally {
      client.cancel()
    }
  },
  'settings.closePairing': closeSession,
  'settings.pairingDeviceName': async () => {
    const info = /** @type {any} */ (await getCurrentSyncServerDeviceInfo().catch(() => ({ name: '' })))
    return info.name?.trim() || t('Settings.Sync Settings.This Device')
  },
  /**
   * Looks for a QR code in a picture of the camera.
   * @param {{ width: number, height: number, luminance: string }} input the brightness of each pixel, in Base64
   */
  'settings.readQrCode': async ({ width, height, luminance }) => {
    const { default: QrScanner } = /** @type {{ default: any }} */ (await import('qr-scanner'))
    // Android WebView's own detector never finds a code, see SyncPairingScanner.vue.
    QrScanner._disableBarcodeDetector = true
    qrEngine ??= QrScanner.createQrEngine()
    const bytes = Uint8Array.from(atob(luminance), character => character.charCodeAt(0))
    const image = new ImageData(width, height)
    for (let index = 0; index < bytes.length; index++) image.data.fill(bytes[index], index * 4, index * 4 + 3)
    for (let index = 3; index < image.data.length; index += 4) image.data[index] = 255
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')
    context?.putImageData(image, 0, 0)
    try {
      const { data } = await QrScanner.scanImage(canvas, { qrEngine: await qrEngine, returnDetailedScanResult: true })
      return data
    } catch {
      // Most pictures show no code.
      return null
    }
  },
}
