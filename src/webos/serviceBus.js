const SERVICE = 'luna://org.opentubex.app.service/'

/**
 * Calls the app's service over webOS' message bus.
 * @param {string} method
 * @param {object} payload
 * @param {(answer: Record<string, any>) => void} onAnswer
 * @returns {object} must stay referenced for as long as answers are expected
 */
export function callService(method, payload, onAnswer) {
  const bridge = new window.PalmServiceBridge()
  bridge.onservicecallback = message => onAnswer(JSON.parse(message))
  bridge.call(SERVICE + method, JSON.stringify(payload))
  return bridge
}
