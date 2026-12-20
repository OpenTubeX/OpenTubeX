import { checkConnection } from './networkRecovery'

let running = false
let initialized = false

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

function setRunning(value) {
  if (running === value) return
  running = value
  ipBlockRecoveryRunEvents.dispatchEvent(new Event('change'))
  // The check backs off during an outage, so look again at once.
  if (!value) checkConnection().catch(() => {})
}

/** Follows the runs of the main process, once per window. */
export function initializeIpBlockRecoveryRun() {
  if (!process.env.IS_ELECTRON || initialized || typeof window.ftElectron?.isIpBlockRecoveryScriptRunning !== 'function') return
  initialized = true
  window.ftElectron.onIpBlockRecoveryScriptStarted(() => setRunning(true))
  window.ftElectron.onIpBlockRecoveryScriptFinished(() => setRunning(false))
  // IPC keeps its order, so events that arrive after the answer are newer.
  window.ftElectron.isIpBlockRecoveryScriptRunning().then(setRunning, () => {})
}
