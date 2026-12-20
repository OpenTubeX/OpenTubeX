import { checkConnection, connectionEvents, getConnectionState } from './networkRecovery'

let running = false
let initialized = false
// Whether the current outage began or showed during a run, so that it ends
// without "Back online". Tracked from startup, as the toasts mount later.
let outageHidden = false

/**
 * Dispatches `change` when an IP block recovery run starts or ends in any
 * window. The script may take the connection down, for example to switch VPN
 * servers, so the connection status and sync wait for it to end.
 */
export const ipBlockRecoveryRunEvents = new EventTarget()

/** Whether an IP block recovery run is in progress */
export function isIpBlockRecoveryRunning() {
  return running
}

/**
 * Whether the connection status stays hidden in the given connection state
 * @param {string} state
 */
export function hidesConnectionStatus(state) {
  return running || (state === 'restored' && outageHidden)
}

function updateOutage() {
  const state = getConnectionState()
  if (state === 'offline') outageHidden = running
  else if (state === 'online') outageHidden = false
}

function setRunning(value) {
  if (running === value) return
  running = value
  updateOutage()
  ipBlockRecoveryRunEvents.dispatchEvent(new Event('change'))
  // The check backs off during an outage, so look again at once.
  if (!value) checkConnection().catch(() => {})
}

/** Follows the runs of the main process, once per window. */
export function initializeIpBlockRecoveryRun() {
  if (!process.env.IS_ELECTRON || initialized || typeof window.ftElectron?.isIpBlockRecoveryScriptRunning !== 'function') return
  initialized = true
  connectionEvents.addEventListener('change', updateOutage)
  window.ftElectron.onIpBlockRecoveryScriptStarted(() => setRunning(true))
  window.ftElectron.onIpBlockRecoveryScriptFinished(() => setRunning(false))
  // IPC keeps its order, so events that arrive after the answer are newer.
  window.ftElectron.isIpBlockRecoveryScriptRunning().then(setRunning, () => {})
}
