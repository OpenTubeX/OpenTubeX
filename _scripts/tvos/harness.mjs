// Runs the tvOS core bundle (dist/tvos/core.js) in a Node.js `vm` context,
// which like the app's JSContext has only the ECMAScript built-ins. The host
// functions match tvos/OpenTubeX/Core/NativeBridge.swift, with Node.js APIs.
//
//     node _scripts/tvos/harness.mjs [--data DIR] [script.mjs]
//
// Without a script, it starts a REPL with `core` set to `OpenTubeXCore`.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import zlib from 'node:zlib'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..')

/**
 * Starts the core in a new context.
 * @param {object} options
 * @param {string} options.dataDirectory where the core's files go
 * @param {string} [options.bundle] the core bundle
 * @param {(level: string, message: string) => void} [options.log]
 * @param {typeof globalThis.fetch} [options.fetch] answers the core's requests
 * @returns {{ context: vm.Context, core: any, dispose: () => void }}
 */
export function createTvosCore({
  dataDirectory,
  bundle = path.join(root, 'dist/tvos/core.js'),
  log = (level, message) => console.error(`[${level}] ${message}`),
  fetch = globalThis.fetch,
}) {
  fs.mkdirSync(dataDirectory, { recursive: true })
  const filePath = name => {
    if (!/^[\w.-]+$/.test(name)) throw new Error(`Invalid file name ${name}`)
    return path.join(dataDirectory, name)
  }
  const files = {
    read: name => fs.existsSync(filePath(name)) ? fs.readFileSync(filePath(name), 'utf8') : null,
    write: (name, contents) => fs.writeFileSync(filePath(name), contents),
    append: (name, contents) => fs.appendFileSync(filePath(name), contents),
    remove: name => fs.rmSync(filePath(name), { force: true }),
  }
  const plugins = createPlugins({ dataDirectory, fetch })
  const { context, dispose } = createScriptContext({ bundle, files, plugins, log, fetch, staticDirectory: path.join(path.dirname(bundle), 'static') })
  return {
    context,
    core: context.OpenTubeXCore,
    dispose() {
      dispose()
      plugins.dispose()
    },
  }
}

/**
 * Runs a bundle in a new context with the app's host functions.
 * @param {object} options
 * @param {string} options.bundle
 * @param {{ read: (name: string) => string | null, write: (name: string, contents: string) => void, append: (name: string, contents: string) => void, remove: (name: string) => void }} options.files
 * @param {Record<string, Record<string, Function>>} options.plugins
 * @param {(level: string, message: string) => void} options.log
 * @param {typeof globalThis.fetch} options.fetch
 */
function createScriptContext({ bundle, files, plugins, log, fetch, staticDirectory }) {
  const context = vm.createContext({})
  // Like a JSContext, which has only the ECMAScript built-ins and no shared memory.
  vm.runInContext('delete globalThis.SharedArrayBuffer; delete globalThis.Atomics', context)
  const { host, dispose } = createNativeHost({ files, plugins, log, fetch, context, staticDirectory })
  context.__opentubexNative = host
  try {
    vm.runInContext(fs.readFileSync(bundle, 'utf8'), context, { filename: bundle })
  } catch (error) {
    // Timers, requests and plugin calls of a core that failed to start must not keep running.
    dispose()
    plugins.dispose?.()
    throw error
  }
  return { context, dispose }
}

/**
 * The host functions of the app, with Node.js. Tests of the runtime modules
 * use them without a context.
 * @param {object} options
 * @param {{ read: (name: string) => string | null, write: (name: string, contents: string) => void, append: (name: string, contents: string) => void, remove: (name: string) => void }} options.files
 * @param {Record<string, Record<string, Function>>} [options.plugins]
 * @param {(level: string, message: string) => void} [options.log]
 * @param {typeof globalThis.fetch} [options.fetch]
 * @param {vm.Context} [options.context] the context values go to, or this realm
 * @param {string} [options.staticDirectory] the app's `static` folder
 */
export function createNativeHost({ files, plugins = {}, log = () => {}, fetch = globalThis.fetch, context, staticDirectory = path.join(root, 'dist/tvos/static') }) {
  const timers = new Map()
  const requests = new Map()
  let nextTimer = 1
  // Set once the host is disposed, after which it starts no more work
  let disposed = false
  // Arrays and typed arrays from this realm are not instances of the
  // context's classes, so values cross as the context's own types, as they do
  // from Swift.
  const toContextBytes = context ? vm.runInContext('(bytes) => new Uint8Array(bytes)', context) : bytes => new Uint8Array(bytes)
  const toContextArray = context ? vm.runInContext('(json) => JSON.parse(json)', context) : json => JSON.parse(json)
  const bytesOf = bytes => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  const host = {
    callPlugin(plugin, method, options, callback) {
      const implementation = plugins[plugin]?.[method]
      if (!implementation) {
        callback(JSON.stringify({ message: `${plugin}.${method} is not implemented on tvOS`, code: 'UNIMPLEMENTED' }), null)
        return
      }
      Promise.resolve()
        .then(() => {
          if (disposed) throw new Error('The core was stopped')
          return implementation(JSON.parse(options))
        })
        .then(result => callback(null, result === undefined ? null : JSON.stringify(result)),
          error => callback(JSON.stringify({ message: String(error?.message ?? error), code: error?.code }), null))
    },
    hasPlugin: plugin => plugin in plugins,
    request(request, body, callback) {
      if (disposed) return
      const controller = new AbortController()
      requests.set(request.id, controller)
      const send = async () => {
        try {
          const response = await fetch(request.url, {
            method: request.method,
            headers: request.headers,
            body: body ? bytesOf(body) : undefined,
            redirect: request.redirect,
            signal: controller.signal,
          })
          const bytes = new Uint8Array(await response.arrayBuffer())
          requests.delete(request.id)
          callback(null, toContextArray(JSON.stringify({
            status: response.status,
            statusText: response.statusText,
            url: response.url,
            redirected: response.redirected,
            headers: [...response.headers],
          })), toContextBytes(bytes))
        } catch (error) {
          requests.delete(request.id)
          if (!controller.signal.aborted) callback(String(error?.cause ?? error), null, null)
        }
      }
      send()
    },
    cancelRequest(id) {
      requests.get(id)?.abort()
      requests.delete(id)
    },
    setTimer(milliseconds, callback) {
      const id = nextTimer++
      if (disposed) return id
      timers.set(id, setTimeout(() => {
        timers.delete(id)
        callback()
      }, milliseconds))
      return id
    },
    clearTimer(id) {
      clearTimeout(timers.get(id))
      timers.delete(id)
    },
    randomBytes: length => toContextBytes(crypto.randomBytes(length)),
    log,
    encodeUtf8: text => toContextBytes(Buffer.from(text, 'utf8')),
    decodeUtf8: (data, fatal) => new TextDecoder('utf-8', { fatal, ignoreBOM: true }).decode(bytesOf(data)),
    digest: (algorithm, data) => toContextBytes(crypto.createHash(algorithm.replace('-', '').toLowerCase()).update(bytesOf(data)).digest()),
    hmac: (hash, key, data) => toContextBytes(crypto.createHmac(hash.replace('-', '').toLowerCase(), bytesOf(key)).update(bytesOf(data)).digest()),
    pbkdf2(hash, password, salt, iterations, bits, callback) {
      crypto.pbkdf2(bytesOf(password), bytesOf(salt), iterations, bits / 8, hash.replace('-', '').toLowerCase(), (error, key) => {
        callback(error ? String(error) : null, error ? null : toContextBytes(key))
      })
    },
    aesGcm(encrypt, key, iv, data, additionalData, tagBits) {
      const algorithm = `aes-${key.length * 8}-gcm`
      const tagLength = tagBits / 8
      if (encrypt) {
        const cipher = crypto.createCipheriv(algorithm, bytesOf(key), bytesOf(iv), { authTagLength: tagLength })
        cipher.setAAD(bytesOf(additionalData))
        return toContextBytes(Buffer.concat([cipher.update(bytesOf(data)), cipher.final(), cipher.getAuthTag()]))
      }
      const bytes = bytesOf(data)
      const decipher = crypto.createDecipheriv(algorithm, bytesOf(key), bytesOf(iv), { authTagLength: tagLength })
      decipher.setAAD(bytesOf(additionalData))
      decipher.setAuthTag(bytes.subarray(bytes.length - tagLength))
      return toContextBytes(Buffer.concat([decipher.update(bytes.subarray(0, bytes.length - tagLength)), decipher.final()]))
    },
    transformCompression(format, compress, data) {
      const input = bytesOf(data)
      const output = format === 'gzip'
        ? (compress ? zlib.gzipSync(input) : zlib.gunzipSync(input))
        : format === 'deflate'
          ? (compress ? zlib.deflateSync(input) : zlib.inflateSync(input))
          : (compress ? zlib.deflateRawSync(input) : zlib.inflateRawSync(input))
      return toContextBytes(output)
    },
    readFile: name => files.read(name),
    writeFile: (name, contents) => files.write(name, contents),
    appendFile: (name, contents) => files.append(name, contents),
    removeFile: name => files.remove(name),
    fileExists: name => files.read(name) !== null,
    readResource(resource) {
      const file = path.join(staticDirectory, resource)
      return file.startsWith(staticDirectory + path.sep) && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
    },
    evaluateIsolated(code) {
      const isolated = vm.createContext({})
      return JSON.stringify(vm.runInContext(code, isolated, { timeout: 10000 }))
    },
    languages: toContextArray(JSON.stringify(['en-US'])),
    userAgent: 'OpenTubeX tvOS core harness',
    platform: 'AppleTV',
  }
  return {
    host,
    dispose() {
      disposed = true
      for (const timer of timers.values()) clearTimeout(timer)
      for (const request of requests.values()) request.abort()
    },
  }
}

/**
 * The native plugins of the app, see tvos/OpenTubeX/Core/NativePlugins.swift.
 * @param {{ dataDirectory: string, fetch: typeof globalThis.fetch }} options
 */
function createPlugins({ dataDirectory, fetch }) {
  const requests = new Map()
  const databases = new Map()
  const database = name => {
    if (typeof name !== 'string' || !/^[a-z0-9-]+$/.test(name)) throw new Error('Invalid library name')
    if (!databases.has(name)) {
      const db = new DatabaseSync(path.join(dataDirectory, `library-${name}.sqlite`))
      db.exec('PRAGMA journal_mode = WAL')
      databases.set(name, db)
    }
    return databases.get(name)
  }
  // The app encrypts secrets with a Keychain key; the harness keeps its key in a file.
  const secretKey = () => {
    const file = path.join(dataDirectory, 'secret-storage.key')
    if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32), { mode: 0o600 })
    else fs.chmodSync(file, 0o600)
    return fs.readFileSync(file)
  }
  return {
    SecretStorage: {
      encrypt: ({ values }) => ({
        values: values.map(value => {
          const iv = crypto.randomBytes(12)
          const cipher = crypto.createCipheriv('aes-256-gcm', secretKey(), iv)
          return Buffer.concat([iv, cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64')
        }),
      }),
      decrypt: ({ values }) => ({
        values: values.map(value => {
          try {
            const bytes = Buffer.from(value, 'base64')
            const decipher = crypto.createDecipheriv('aes-256-gcm', secretKey(), bytes.subarray(0, 12))
            decipher.setAuthTag(bytes.subarray(bytes.length - 16))
            return Buffer.concat([decipher.update(bytes.subarray(12, bytes.length - 16)), decipher.final()]).toString('utf8')
          } catch {
            return null
          }
        }),
      }),
    },
    IOSHttp: {
      async request({ requestId, url, method = 'GET', headers = {}, data, responseType, disableRedirects, connectTimeout = 30000 }) {
        const controller = new AbortController()
        requests.set(requestId, controller)
        const timer = setTimeout(() => controller.abort(new Error('The request timed out.')), connectTimeout)
        try {
          const response = await fetch(url, {
            method,
            headers,
            body: data,
            redirect: disableRedirects ? 'manual' : 'follow',
            signal: controller.signal,
          })
          const bytes = Buffer.from(await response.arrayBuffer())
          return {
            status: response.status,
            headers: Object.fromEntries(response.headers),
            url: response.url,
            data: responseType === 'arraybuffer' || responseType === 'blob' ? bytes.toString('base64') : bytes.toString('utf8'),
          }
        } catch (error) {
          throw new Error(controller.signal.aborted ? 'cancelled' : `Failed to fetch: ${error.cause ?? error}`, { cause: error })
        } finally {
          clearTimeout(timer)
          requests.delete(requestId)
        }
      },
      abort({ requestId }) {
        requests.get(requestId)?.abort()
      },
    },
    LibraryDatabase: {
      execute({ name, statements, transaction = false }) {
        const db = database(name)
        if (transaction) db.exec('BEGIN IMMEDIATE')
        try {
          const results = statements.map(([sql, params = []]) => {
            const statement = db.prepare(sql)
            statement.setReturnArrays?.(true)
            if (statement.columns().length === 0) {
              statement.run(...params)
              return []
            }
            return statement.all(...params).map(row => Array.isArray(row) ? row : Object.values(row))
          })
          if (transaction) db.exec('COMMIT')
          return { results }
        } catch (error) {
          if (transaction && db.isTransaction) db.exec('ROLLBACK')
          throw error
        }
      },
      drop({ name }) {
        databases.get(name)?.close()
        databases.delete(name)
        for (const suffix of ['', '-wal', '-shm', '-journal']) fs.rmSync(path.join(dataDirectory, `library-${name}.sqlite${suffix}`), { force: true })
      },
    },
    dispose() {
      for (const request of requests.values()) request.abort()
      for (const db of databases.values()) db.close()
    },
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const dataIndex = args.indexOf('--data')
  const temporary = dataIndex === -1
  const dataDirectory = temporary
    ? fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'opentubex-tvos-'))
    : args.splice(dataIndex, 2)[1]
  // A data directory the harness made goes away with it.
  const removeData = () => {
    if (temporary) fs.rmSync(dataDirectory, { recursive: true, force: true })
  }
  let started
  try {
    started = createTvosCore({ dataDirectory })
  } catch (error) {
    removeData()
    throw error
  }
  const { core } = started
  const dispose = () => {
    started.dispose()
    removeData()
  }
  if (args[0]) {
    try {
      const { default: run } = await import(path.resolve(args[0]))
      await run(core)
    } finally {
      dispose()
    }
  } else {
    const repl = await import('node:repl')
    const server = repl.start({ prompt: 'tvos> ' })
    server.context.core = core
    server.on('exit', dispose)
  }
}
