// Runs the tvOS core bundle (dist/tvos/core.js) in a Node.js `vm` context,
// which like the app's JSContext has only the ECMAScript built-ins. The host
// functions match tvos/OpenTubeX/Core/NativeBridge.swift, with Node.js APIs.
//
//     node _scripts/tvosHarness.mjs [--data DIR] [script.mjs]
//
// Without a script, it starts a REPL with `core` set to `OpenTubeXCore`.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import zlib from 'node:zlib'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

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
  const plugins = createPlugins({ dataDirectory, fetch, log })
  const { context, dispose } = createScriptContext({ bundle, files, plugins, log, fetch })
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
function createScriptContext({ bundle, files, plugins, log, fetch }) {
  const timers = new Map()
  const requests = new Map()
  let nextTimer = 1
  const context = vm.createContext({})
  // Arrays and typed arrays from this realm are not instances of the
  // context's classes, so values cross as the context's own types, as they do
  // from Swift.
  const toContextBytes = vm.runInContext('(bytes) => new Uint8Array(bytes)', context)
  const toContextArray = vm.runInContext('(json) => JSON.parse(json)', context)
  const bytesOf = bytes => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  const host = {
    callPlugin(plugin, method, options, callback) {
      const implementation = plugins[plugin]?.[method]
      if (!implementation) {
        callback(JSON.stringify({ message: `${plugin}.${method} is not implemented on tvOS`, code: 'UNIMPLEMENTED' }), null)
        return
      }
      Promise.resolve()
        .then(() => implementation(JSON.parse(options)))
        .then(result => callback(null, result === undefined ? null : JSON.stringify(result)),
          error => callback(JSON.stringify({ message: String(error?.message ?? error), code: error?.code }), null))
    },
    hasPlugin: plugin => plugin in plugins,
    request(request, body, callback) {
      const controller = new AbortController()
      requests.set(request.id, controller)
      fetch(request.url, {
        method: request.method,
        headers: request.headers,
        body: body ? bytesOf(body) : undefined,
        redirect: request.redirect,
        signal: controller.signal,
      }).then(async response => {
        const bytes = new Uint8Array(await response.arrayBuffer())
        requests.delete(request.id)
        callback(null, toContextArray(JSON.stringify({
          status: response.status,
          statusText: response.statusText,
          url: response.url,
          redirected: response.redirected,
          headers: [...response.headers],
        })), toContextBytes(bytes))
      }, error => {
        requests.delete(request.id)
        if (!controller.signal.aborted) callback(String(error.cause ?? error), null, null)
      })
    },
    cancelRequest(id) {
      requests.get(id)?.abort()
      requests.delete(id)
    },
    setTimer(milliseconds, callback) {
      const id = nextTimer++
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
    evaluateIsolated(code) {
      const isolated = vm.createContext({})
      return JSON.stringify(vm.runInContext(code, isolated, { timeout: 10000 }))
    },
    languages: toContextArray(JSON.stringify(['en-US'])),
    userAgent: 'OpenTubeX tvOS core harness',
    platform: 'AppleTV',
  }
  context.__opentubexNative = host
  vm.runInContext(fs.readFileSync(bundle, 'utf8'), context, { filename: bundle })
  return {
    context,
    dispose() {
      for (const timer of timers.values()) clearTimeout(timer)
      for (const request of requests.values()) request.abort()
    },
  }
}

/** Files that last as long as their context, for BotGuard's context. */
function memoryFiles() {
  const contents = new Map()
  return {
    read: name => contents.get(name) ?? null,
    write: (name, value) => contents.set(name, value),
    append: (name, value) => contents.set(name, (contents.get(name) ?? '') + value),
    remove: name => contents.delete(name),
  }
}

/**
 * The native plugins of the app, see tvos/OpenTubeX/Core/NativePlugins.swift.
 * @param {{ dataDirectory: string, fetch: typeof globalThis.fetch, log: (level: string, message: string) => void }} options
 */
function createPlugins(options) {
  const plugins = createAllPlugins(options)
  // Outside a browser, BotGuard only returns unattested tokens, which YouTube
  // serves about a minute of media for, so the app leaves it out.
  // TVOS_BOTGUARD=1 adds it for experiments.
  if (!process.env.TVOS_BOTGUARD) delete plugins.PoToken
  return plugins
}

function createAllPlugins({ dataDirectory, fetch, log }) {
  const requests = new Map()
  const databases = new Map()
  /** @type {{ context: vm.Context, dispose: () => void, expiresAt: number } | null} */
  let attestation = null
  const database = name => {
    if (typeof name !== 'string' || !/^[a-z0-9-]+$/.test(name)) throw new Error('Invalid library name')
    if (!databases.has(name)) {
      const db = new DatabaseSync(path.join(dataDirectory, `library-${name}.sqlite`))
      db.exec('PRAGMA journal_mode = WAL')
      databases.set(name, db)
    }
    return databases.get(name)
  }
  return {
    // Each BotGuard run gets a new context with no plugins or files of the app.
    PoToken: {
      async generate({ videoId, sessionContext, initialAttestationData, ytConfig }) {
        if (process.env.TVOS_SAVE_BOTGUARD) fs.writeFileSync(process.env.TVOS_SAVE_BOTGUARD, JSON.stringify({ videoId, sessionContext, initialAttestationData, ytConfig }))
        attestation?.dispose()
        attestation = null
        const run = createScriptContext({ bundle: path.join(root, 'dist/tvos/botguard.js'), files: memoryFiles(), plugins: {}, log, fetch })
        try {
          const { token, validForSeconds } = await run.context.OpenTubeXBotGuard.generate(videoId, sessionContext, initialAttestationData, ytConfig)
          if (typeof validForSeconds === 'number' && validForSeconds > 0) {
            attestation = { ...run, expiresAt: Date.now() + validForSeconds * 1000 }
          } else {
            run.dispose()
          }
          return { token }
        } catch (error) {
          run.dispose()
          throw error
        }
      },
      async mint({ videoId }) {
        if (!attestation || Date.now() >= attestation.expiresAt) return {}
        return { token: await attestation.context.OpenTubeXBotGuard.mint(videoId) }
      },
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
      attestation?.dispose()
      for (const request of requests.values()) request.abort()
      for (const db of databases.values()) db.close()
    },
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const dataIndex = args.indexOf('--data')
  const dataDirectory = dataIndex === -1
    ? fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'opentubex-tvos-'))
    : args.splice(dataIndex, 2)[1]
  const { core, dispose } = createTvosCore({ dataDirectory })
  if (args[0]) {
    const { default: run } = await import(path.resolve(args[0]))
    try {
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
