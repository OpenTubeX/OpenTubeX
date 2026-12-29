// @ts-check
// Connects the core to the native app. The app sends one message with a port
// right after the page loaded, and every call, result and event uses that port.

/** @type {MessagePort | null} */
let port = null
/** @type {string[]} messages from before the app connected */
const waiting = []
/** @type {Map<number, AbortController>} */
const running = new Map()

/** @param {unknown} message */
function post(message) {
  const text = JSON.stringify(message)
  if (port) port.postMessage(text)
  else waiting.push(text)
}

/**
 * @param {string} name
 * @param {unknown} [data]
 */
export function emit(name, data) {
  post({ event: name, data: data ?? null })
}

/**
 * Serves the app's calls. Each method gets its input and a signal that aborts
 * once the app no longer waits for the result.
 * @param {Record<string, (input: any, context: { signal: AbortSignal }) => unknown>} api
 * @param {(method: string) => Promise<void>} [load] adds methods that `api` gets once they are needed
 */
export function serve(api, load) {
  /** @param {MessageEvent<string>} event */
  async function onMessage({ data }) {
    const { id, method, input, cancel } = JSON.parse(data)
    if (cancel) {
      running.get(id)?.abort()
      return
    }
    const controller = new AbortController()
    running.set(id, controller)
    try {
      if (!Object.hasOwn(api, method)) await load?.(method)
      // The app may have canceled the call meanwhile, which a listener for it would miss.
      if (controller.signal.aborted) return
      if (!Object.hasOwn(api, method)) throw new Error(`The core has no method ${method}`)
      const result = await api[method](input ?? {}, { signal: controller.signal })
      if (!controller.signal.aborted) post({ id, result: result ?? null })
    } catch (error) {
      if (controller.signal.aborted) return
      console.error(`${method} failed`, error)
      post({ id, error: { message: error?.message || String(error), name: error?.name ?? 'Error', code: typeof error?.code === 'string' ? error.code : null } })
    } finally {
      running.delete(id)
    }
  }

  window.addEventListener('message', event => {
    if (event.data !== 'opentubex-core' || !event.ports[0]) return
    port = event.ports[0]
    port.onmessage = onMessage
    for (const text of waiting.splice(0)) port.postMessage(text)
  })
}
