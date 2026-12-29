// QuickJS can abort its WASM module while it frees a runtime
const RUNTIME_ABORT = /^RuntimeError: Aborted\(Assertion failed: list_empty\(&rt->gc_obj_list\), at: .*JS_FreeRuntime\)/

// The interpreter keeps about 10 MiB, and only opening a video needs it.
const IDLE_MS = 30_000

export class PlayerScriptEvaluator {
  /** @type {Worker | null} */
  worker = null
  nextId = 0
  /** @type {Map<number, {resolve: (value: unknown) => void, reject: (error: Error) => void, timer: ReturnType<typeof setTimeout>}>} */
  requests = new Map()
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  idleTimer

  /** @param {() => Worker} createWorker */
  constructor(createWorker) {
    this.createWorker = createWorker
  }

  /**
   * Evaluates a script, and once more in a new worker after a runtime abort.
   * @param {string} code
   * @returns {Promise<unknown>}
   */
  async evaluate(code) {
    if (typeof code !== 'string') throw new TypeError('Player code must be a string')
    // Bound source before structured cloning allocates another host copy.
    if (code.length > 4 * 1024 * 1024) throw new Error('Player code is too large')
    try {
      return await this.run(code)
    } catch (error) {
      if (!RUNTIME_ABORT.test(error.message)) throw error
      return this.run(code)
    }
  }

  /**
   * @param {string} code
   * @returns {Promise<unknown>}
   */
  run(code) {
    return new Promise((resolve, reject) => {
      if (!this.worker) this.startWorker()
      const worker = this.worker
      const id = ++this.nextId
      clearTimeout(this.idleTimer)
      const timer = setTimeout(() => this.fail(worker, new Error('Player-script evaluation timed out')), 30_000)
      this.requests.set(id, { resolve, reject, timer })
      worker.postMessage({ id, code })
    })
  }

  /**
   * Start the worker and load its interpreter while the caller is still waiting
   * for the network, so the first script does not wait for both. A running
   * worker gets the script too, which keeps it from stopping before then.
   */
  prewarm() {
    this.evaluate('return 0').catch(() => {})
  }

  /** Start a worker and connect responses to pending evaluations. */
  startWorker() {
    const worker = this.createWorker()
    this.worker = worker
    worker.addEventListener('message', ({ data }) => {
      const request = this.requests.get(data?.id)
      if (worker !== this.worker || !request) return
      // An aborted module fails every script it runs
      if (RUNTIME_ABORT.test(data.error)) {
        this.fail(worker, new Error(data.error))
        return
      }
      this.requests.delete(data.id)
      clearTimeout(request.timer)
      if (typeof data.error === 'string') request.reject(new Error(data.error))
      else request.resolve(data.result)
      if (this.requests.size === 0) {
        this.idleTimer = setTimeout(() => this.fail(worker, new Error('The player-script worker stopped')), IDLE_MS)
      }
    })
    worker.addEventListener('error', () => this.fail(worker, new Error('The player-script worker failed')))
    worker.addEventListener('messageerror', () => this.fail(worker, new Error('Invalid player-script worker response')))
  }

  /**
   * @param {Worker} worker
   * @param {Error} error
   */
  fail(worker, error) {
    if (worker !== this.worker) return
    clearTimeout(this.idleTimer)
    worker.terminate()
    this.worker = null
    for (const request of this.requests.values()) {
      clearTimeout(request.timer)
      request.reject(error)
    }
    this.requests.clear()
  }
}
