// @ts-check

/**
 * How Electron windows reach the datastore methods that OpenTubeX added, see
 * `./api.js`: each method is one table entry, from which this module builds
 * the window's proxy, the main process's dispatcher, and the mutations other
 * windows apply.
 *
 * Requests carry the method's arguments as an array, and the method's name as
 * the action. Upstream's own methods keep their `DBActions` and the `case`s in
 * `src/main/datastoreIpc.js`, which hand the other actions to this module.
 */

/**
 * The event other windows apply when a seen-marks setting merged marks.
 */
export const SEEN_MARKS_SYNC_EVENT = 'mergeSeenMarks'

/**
 * @typedef {{ event: number | string, data?: unknown }} SyncMessage
 *
 * @typedef {object} SendOptions
 * @property {boolean} [inWorker] serialize the request in a worker first, for large payloads
 * @property {() => void} [beforeSend] runs right before the request is sent, and may throw to cancel it
 * @property {boolean} [replacesState] whether a full read replaces what the window shows
 * @property {boolean} [scoped] send the active data scope, see `dataScope.js`
 * @property {boolean} [raw] the arguments are already plain data that IPC may
 *   copy as they are, keeping `undefined` values that JSON would drop
 * @property {boolean} [args] the data is the arguments of one of the methods here
 *
 * @typedef {object} DispatchContext
 * @property {any} store the base handlers of the collection, in the request's data scope
 * @property {string | null} scope the request's data scope
 * @property {(message: SyncMessage) => void} broadcast sends a change to the other windows
 * @property {(_id: string, changes: unknown) => void} [syncSeenMarkChanges] sends merged seen marks to the other windows
 *
 * @typedef {object} DatastoreMethod
 * @property {number} [action] the action, when it must be one of upstream's `DBActions`, such as full reads
 * @property {(...args: any[]) => unknown} [send] the request's data, the arguments by default
 * @property {(...args: any[]) => SendOptions} [options]
 * @property {(reply: any) => unknown} [parse] turns the main process's reply into the result
 * @property {boolean} [internal] whether the proxy leaves the method out, for requests the proxy sends itself
 * @property {(args: any[]) => void} [validate] throws a `TypeError` for arguments the main process refuses
 * @property {(store: any, args: any[], context: DispatchContext & Record<string, any>) => unknown} [run]
 *   runs the request in the main process, `store[method](...args)` by default
 * @property {(args: any[], result: any, context: DispatchContext) => SyncMessage | null} [broadcast]
 *   the change the other windows apply, or null when nothing changed
 * @property {(args: any[], result: any, context: DispatchContext) => [string, unknown] | null} [seenMarks]
 *   the seen-marks setting and the changes the request merged into it
 * @property {(result: any) => unknown} [reply] what the main process sends back, the result by default
 *
 * @typedef {string | ((commit: (type: string, payload?: unknown) => void, data: any) => void)} SyncMutation
 *
 * @typedef {object} DatastoreApi
 * @property {string} name
 * @property {Record<string, DatastoreMethod>} methods
 * @property {Record<string | number, SyncMutation>} mutations how other windows apply the events of these methods
 * @property {Map<number | string, [string, DatastoreMethod]>} byAction
 */

/**
 * @param {string} name used in error messages
 * @param {Record<string, DatastoreMethod>} methods
 * @param {Record<string | number, SyncMutation>} [mutations]
 * @returns {DatastoreApi}
 */
export function defineDatastoreApi(name, methods, mutations = {}) {
  /** @type {DatastoreApi['byAction']} */
  const byAction = new Map()
  for (const [method, entry] of Object.entries(methods)) byAction.set(entry.action ?? method, [method, entry])
  return { name, methods, mutations, byAction }
}

/**
 * Throws a `TypeError` with `message` unless `condition` holds.
 * @param {boolean} condition
 * @param {string} message
 * @returns {asserts condition}
 */
export function check(condition, message) {
  if (!condition) throw new TypeError(message)
}

/** @param {unknown[]} args */
function trimArgs(args) {
  let length = args.length
  while (length > 0 && args[length - 1] === undefined) length--
  return length === args.length ? args : args.slice(0, length)
}

/**
 * Adds a method to `target` for each of the API's methods, which sends its
 * request through `send`.
 * @template {object} T
 * @param {T} target
 * @param {DatastoreApi} api
 * @param {(action: number | string, data: unknown, options?: SendOptions) => Promise<unknown>} send
 * @returns {T}
 */
export function installDatastoreProxy(target, api, send) {
  for (const [method, entry] of Object.entries(api.methods)) {
    if (entry.internal) continue
    if (Object.hasOwn(target, method)) throw new Error(`${api.name}.${method} is defined twice`)
    const { action = method, parse } = entry
    Object.defineProperty(target, method, {
      configurable: true,
      writable: true,
      value: (/** @type {unknown[]} */ ...args) => {
        const response = send(action, entry.send ? entry.send(...args) : trimArgs(args), { ...entry.options?.(...args), args: true })
        return parse ? response.then(parse) : response
      },
    })
  }
  return target
}

/**
 * Runs a request for one of the API's methods in the main process and sends
 * the change it made to the other windows.
 * @param {DatastoreApi} api
 * @param {unknown} action
 * @param {unknown} data the arguments
 * @param {DispatchContext & Record<string, any>} context
 */
export async function dispatchDatastoreAction(api, action, data, context) {
  const found = (typeof action === 'string' || typeof action === 'number') ? api.byAction.get(action) : undefined
  check(found !== undefined, `invalid ${api.name} db action`)
  const args = data === undefined ? [] : data
  check(Array.isArray(args), `invalid ${api.name} db arguments`)
  const [method, entry] = found
  entry.validate?.(args)
  const result = await (entry.run ? entry.run(context.store, args, context) : context.store[method](...args))
  const message = entry.broadcast?.(args, result, context)
  if (message) context.broadcast(message)
  const seenMarks = entry.seenMarks?.(args, result, context)
  if (seenMarks) context.syncSeenMarkChanges?.(...seenMarks)
  return entry.reply ? entry.reply(result) : result
}

/**
 * Applies a change of another window, when it is one of the API's events.
 * @param {DatastoreApi} api
 * @param {number | string} event
 * @param {unknown} data
 * @param {(type: string, payload?: unknown) => void} commit
 * @returns {boolean} whether the event is one of the API's
 */
export function applySyncEvent(api, event, data, commit) {
  if (!Object.hasOwn(api.mutations, event)) return false
  const mutation = api.mutations[event]
  if (typeof mutation === 'string') commit(mutation, data)
  else mutation(commit, data)
  return true
}

/**
 * @typedef {{ name: string, message: string, code?: string, errorType?: string }} SerializedError
 */

const ERROR_TYPES = /** @type {Record<string, ErrorConstructor>} */ ({
  Error, TypeError, RangeError, SyntaxError, ReferenceError, EvalError, URIError,
})

/**
 * What crosses IPC of an error a datastore request threw. Electron passes on
 * only the message of errors that handlers throw.
 * @param {unknown} error
 * @returns {SerializedError}
 */
export function serializeDatastoreError(error) {
  if (typeof error !== 'object' || error === null) return { name: 'Error', message: String(error) }
  const { name, message, code, errorType } = /** @type {Record<string, unknown>} */ (error)
  /** @type {SerializedError} */
  const serialized = {
    name: typeof name === 'string' ? name : 'Error',
    message: typeof message === 'string' ? message : String(error),
  }
  if (typeof code === 'string') serialized.code = code
  if (typeof errorType === 'string') serialized.errorType = errorType
  return serialized
}

/**
 * Rebuilds an error from {@link serializeDatastoreError}, so callers can
 * check its type. Rethrows any other error.
 * @param {unknown} error
 * @returns {never}
 */
export function throwDatastoreError(error) {
  // Errors, also those of other realms, are not plain objects.
  if (typeof error !== 'object' || error === null || Object.getPrototypeOf(error) !== Object.prototype) throw error
  const { name, message, code, errorType } = /** @type {Partial<SerializedError>} */ (error)
  if (typeof name !== 'string' || typeof message !== 'string') throw error
  const rebuilt = new (Object.hasOwn(ERROR_TYPES, name) ? ERROR_TYPES[name] : Error)(message)
  if (rebuilt.name !== name) rebuilt.name = name
  if (code !== undefined) Object.assign(rebuilt, { code })
  if (errorType !== undefined) Object.assign(rebuilt, { errorType })
  throw rebuilt
}

/**
 * Parses a document's stored JSON text. Documents saved with dates keep them
 * in NeDB's `{ "$$date": … }` form, which its reviver turns back into dates.
 * @param {string} text
 */
export function parseStoredDocument(text) {
  return text.includes('"$$date"')
    ? JSON.parse(text, (key, value) => key === '$$date' ? new Date(value) : (value?.$$date ?? value))
    : JSON.parse(text)
}
