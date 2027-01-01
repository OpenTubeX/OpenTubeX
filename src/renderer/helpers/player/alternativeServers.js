// Servers usually send data within a few hundred milliseconds. Bilibili's can
// then take many seconds for a part of the video that they haven't cached.
const INITIAL_PATIENCE_MS = 1_500

/** Tries both servers twice, and switches without the long delay that an overloaded server would need */
export const TWO_SERVER_RETRY_PARAMETERS = { maxAttempts: 4, baseDelay: 50 }

/**
 * Chooses between the two servers of streams that are available on both, such as
 * Bilibili's. Neither is always faster, so a segment that the preferred server
 * doesn't send in time comes from the other one, which is then preferred.
 * @returns {(request: shaka.extern.Request) => boolean} runs for every attempt of a
 *   segment request, and returns whether the segment is on two servers
 */
export function createServerSelector() {
  let preferredIndex = 0
  let patience = INITIAL_PATIENCE_MS
  let requestsSinceSwitch = Infinity
  /** What the first attempts of requests used. @type {WeakMap<shaka.extern.Request, { index: number, retryParameters: shaka.extern.RetryParameters }>} */
  const firstAttempts = new WeakMap()

  return request => {
    if (request.uris.length !== 2) return false
    if (request.attempt === 0) {
      firstAttempts.set(request, { index: preferredIndex, retryParameters: request.retryParameters })
      requestsSinceSwitch++
      // Shaka requests the next URI with each attempt
      if (preferredIndex === 1) request.uris = request.uris.toReversed()
    }
    const { index, retryParameters } = firstAttempts.get(request)
    // Of several requests that fail together, only the first one switches
    if (request.attempt > 0 && (index + request.attempt - 1) % 2 === preferredIndex) {
      // The connection is slow when the other server didn't even send the first audio and video in time
      if (requestsSinceSwitch <= 2) patience *= 2
      preferredIndex = 1 - preferredIndex
      requestsSinceSwitch = 0
    }
    const timeout = patience * 2 ** request.attempt
    request.retryParameters = {
      ...retryParameters,
      connectionTimeout: Math.min(timeout, retryParameters.connectionTimeout),
      stallTimeout: Math.min(timeout, retryParameters.stallTimeout)
    }
    return true
  }
}
