// @ts-check
import { readFile } from 'node:fs/promises'
import net from 'node:net'
import { homedir, hostname } from 'node:os'
import path from 'node:path'

import { withTimeout } from './promiseTimeout.js'

// Electron has no API for Chromium's Picture-in-Picture window, which Chromium
// opens without an icon on X11. This speaks just enough of the X11 protocol to
// find that window and set its icon, so no native module is needed.

const ATOM = 4
const CARDINAL = 6
const WINDOW = 33
const FAMILY_LOCAL = 256
const FAMILY_WILD = 65535
const AUTH_NAME = 'MIT-MAGIC-COOKIE-1'
const ICON_SIZES = [16, 24, 32, 48, 64, 128]

/** @param {number} length */
const pad = length => (4 - length % 4) % 4

/**
 * @param {string} display a DISPLAY value such as `:0`, `:1.0` or `localhost:10.0`
 * @returns {{ host: string, number: number, screen: number } | null}
 */
export function parseDisplay(display) {
  const match = /^([^:]*):(\d+)(?:\.(\d+))?$/.exec(display)
  return match && { host: match[1], number: Number(match[2]), screen: Number(match[3] ?? 0) }
}

/**
 * Finds the cookie for a display in an Xauthority file.
 * @param {Buffer} data
 * @param {number} displayNumber
 * @param {string} [localHost]
 * @returns {Buffer | null}
 */
export function findXauthorityCookie(data, displayNumber, localHost = hostname()) {
  let offset = 0
  const read = () => {
    const length = data.readUInt16BE(offset)
    const value = data.subarray(offset + 2, offset + 2 + length)
    if (value.length !== length) throw new RangeError('Truncated Xauthority entry')
    offset += 2 + length
    return value
  }
  try {
    while (offset < data.length) {
      const family = data.readUInt16BE(offset)
      offset += 2
      const address = read().toString('latin1')
      const number = read().toString('latin1')
      const name = read().toString('latin1')
      const cookie = read()
      if ((family === FAMILY_WILD || (family === FAMILY_LOCAL && address === localHost)) &&
        (number === '' || number === String(displayNumber)) && name === AUTH_NAME) {
        return cookie
      }
    }
  } catch {}
  return null
}

/**
 * Encodes images as a `_NET_WM_ICON` value: for each size, its width and
 * height, then its pixels as non-premultiplied ARGB in client byte order.
 * @param {{ width: number, height: number, bitmap: Buffer }[]} images premultiplied BGRA, as Electron's `toBitmap` returns
 */
export function encodeNetWmIcon(images) {
  const result = Buffer.alloc(images.reduce((total, { width, height }) => total + 8 + width * height * 4, 0))
  let offset = 0
  for (const { width, height, bitmap } of images) {
    result.writeUInt32LE(width, offset)
    result.writeUInt32LE(height, offset + 4)
    offset += 8
    for (let pixel = 0; pixel < width * height * 4; pixel += 4) {
      const alpha = bitmap[pixel + 3]
      for (let channel = 0; channel < 3; channel++) {
        const value = bitmap[pixel + channel]
        result[offset + channel] = alpha === 0 ? 0 : Math.min(255, Math.round(value * 255 / alpha))
      }
      result[offset + 3] = alpha
      offset += 4
    }
  }
  return result
}

/**
 * @param {Electron.NativeImage} image
 * @param {number} maxRequestLength in four-byte units
 */
function encodeIcon(image, maxRequestLength) {
  // A ChangeProperty request has 6 units besides the data.
  let units = 6
  const sizes = ICON_SIZES.filter(size => (units += 2 + size * size) <= maxRequestLength)
  return encodeNetWmIcon(sizes.map(size => ({
    width: size,
    height: size,
    bitmap: image.resize({ width: size, height: size, quality: 'best' }).toBitmap()
  })))
}

class X11Connection {
  /** @type {net.Socket} */
  #socket
  #buffer = Buffer.alloc(0)
  #sequence = 0
  /** @type {{ sequence: number, resolve: (reply?: Buffer) => void, reject: (error: Error) => void }[]} */
  #pending = []
  /** @type {((data: Buffer) => void) | null} */
  #onSetup = null
  root = 0
  maxRequestLength = 0

  /** @param {net.Socket} socket */
  constructor(socket) {
    this.#socket = socket
    socket.on('data', data => this.#receive(data))
    socket.on('error', error => this.#fail(error))
    socket.on('close', () => this.#fail(new Error('X11 connection closed')))
  }

  /**
   * @param {Buffer | null} cookie
   * @param {number} screen
   */
  async setup(cookie, screen) {
    const name = cookie ? Buffer.from(AUTH_NAME, 'latin1') : Buffer.alloc(0)
    const data = cookie ?? Buffer.alloc(0)
    const request = Buffer.alloc(12 + name.length + pad(name.length) + data.length + pad(data.length))
    request.write('l', 0, 'latin1')
    request.writeUInt16LE(11, 2)
    request.writeUInt16LE(name.length, 6)
    request.writeUInt16LE(data.length, 8)
    name.copy(request, 12)
    data.copy(request, 12 + name.length + pad(name.length))
    const reply = await new Promise((resolve, reject) => {
      this.#onSetup = resolve
      this.#pending.push({ sequence: -1, resolve: () => {}, reject })
      this.#socket.write(request)
    })
    this.#pending = []
    if (reply[0] !== 1) throw new Error(`X11 server refused the connection: ${reply.subarray(8, 8 + reply[1]).toString('latin1')}`)
    this.maxRequestLength = reply.readUInt16LE(26)
    const screenCount = reply[28]
    let offset = 40 + reply.readUInt16LE(24) + pad(reply.readUInt16LE(24)) + reply[29] * 8
    if (screen >= screenCount) throw new Error('X11 screen does not exist')
    for (let index = 0; index < screen; index++) {
      const depths = reply[offset + 39]
      offset += 40
      for (let depth = 0; depth < depths; depth++) offset += 8 + reply.readUInt16LE(offset + 2) * 24
    }
    this.root = reply.readUInt32LE(offset)
  }

  /** @param {Buffer} data */
  #receive(data) {
    this.#buffer = Buffer.concat([this.#buffer, data])
    if (this.#onSetup) {
      if (this.#buffer.length < 8) return
      const length = 8 + this.#buffer.readUInt16LE(6) * 4
      if (this.#buffer.length < length) return
      const onSetup = this.#onSetup
      this.#onSetup = null
      onSetup(this.#buffer.subarray(0, length))
      this.#buffer = this.#buffer.subarray(length)
    }
    while (this.#buffer.length >= 32) {
      const type = this.#buffer[0]
      const length = type === 1 ? 32 + this.#buffer.readUInt32LE(4) * 4 : 32
      if (this.#buffer.length < length) return
      const message = this.#buffer.subarray(0, length)
      this.#buffer = this.#buffer.subarray(length)
      // Events have other types; this client asks for none.
      if (type > 1) continue
      const sequence = message.readUInt16LE(2)
      // Requests without a reply before this one succeeded.
      while (this.#pending.length > 0 && this.#pending[0].sequence !== sequence) this.#pending.shift()?.resolve()
      const request = this.#pending.shift()
      if (type === 0) request?.reject(new Error(`X11 error ${message[1]}`))
      else request?.resolve(message)
    }
  }

  /** @param {Error} error */
  #fail(error) {
    for (const request of this.#pending.splice(0)) request.reject(error)
  }

  /**
   * @param {Buffer} request
   * @returns {Promise<Buffer | undefined>} the reply, or undefined for a request without one once a later reply arrives
   */
  #send(request) {
    const sequence = ++this.#sequence & 0xffff
    return new Promise((resolve, reject) => {
      this.#pending.push({ sequence, resolve, reject })
      this.#socket.write(request)
    })
  }

  /** @param {string} name */
  async internAtom(name) {
    const bytes = Buffer.from(name, 'latin1')
    const request = Buffer.alloc(8 + bytes.length + pad(bytes.length))
    request[0] = 16
    request.writeUInt16LE(request.length / 4, 2)
    request.writeUInt16LE(bytes.length, 4)
    bytes.copy(request, 8)
    const reply = /** @type {Buffer} */ (await this.#send(request))
    return reply.readUInt32LE(8)
  }

  /**
   * Reads a property with 32-bit values.
   * @param {number} window
   * @param {number} property
   * @param {number} type
   * @returns {Promise<number[]>}
   */
  async getProperty32(window, property, type) {
    const request = Buffer.alloc(24)
    request[0] = 20
    request.writeUInt16LE(6, 2)
    request.writeUInt32LE(window, 4)
    request.writeUInt32LE(property, 8)
    request.writeUInt32LE(type, 12)
    request.writeUInt32LE(0x10000, 20)
    const reply = /** @type {Buffer} */ (await this.#send(request))
    if (reply[1] !== 32 || reply.readUInt32LE(8) !== type) return []
    const values = []
    for (let index = 0; index < reply.readUInt32LE(16); index++) values.push(reply.readUInt32LE(32 + index * 4))
    return values
  }

  /**
   * @param {number} window
   * @returns {Promise<number[]>}
   */
  async queryTree(window) {
    const request = Buffer.alloc(8)
    request[0] = 15
    request.writeUInt16LE(2, 2)
    request.writeUInt32LE(window, 4)
    const reply = /** @type {Buffer} */ (await this.#send(request))
    const children = []
    for (let index = 0; index < reply.readUInt16LE(16); index++) children.push(reply.readUInt32LE(32 + index * 4))
    return children
  }

  /**
   * Replaces a property with 32-bit values.
   * @param {number} window
   * @param {number} property
   * @param {number} type
   * @param {Buffer} data
   */
  async changeProperty32(window, property, type, data) {
    const request = Buffer.alloc(24 + data.length)
    if (request.length / 4 > this.maxRequestLength) throw new Error('X11 property is too large')
    request[0] = 18
    request.writeUInt16LE(request.length / 4, 2)
    request.writeUInt32LE(window, 4)
    request.writeUInt32LE(property, 8)
    request.writeUInt32LE(type, 12)
    request[16] = 32
    request.writeUInt32LE(data.length / 4, 20)
    data.copy(request, 24)
    // GetInputFocus has a reply, which tells that the change went through.
    const sync = Buffer.alloc(4)
    sync[0] = 43
    sync.writeUInt16LE(1, 2)
    await Promise.all([this.#send(request), this.#send(sync)])
  }

  close() {
    this.#socket.destroy()
  }
}

/**
 * @template T
 * @param {(connection: X11Connection) => Promise<T>} operation
 * @param {NodeJS.ProcessEnv} environment
 * @returns {Promise<T>}
 */
async function withX11Connection(operation, environment) {
  const display = parseDisplay(environment.DISPLAY ?? '')
  if (display === null) throw new Error('DISPLAY is not set')
  const local = display.host === '' || display.host === 'unix'
  const authorityFile = environment.XAUTHORITY || path.join(homedir(), '.Xauthority')
  const cookie = await readFile(authorityFile).then(data => findXauthorityCookie(data, display.number), () => null)
  const socket = local ? net.connect(`/tmp/.X11-unix/X${display.number}`) : net.connect(6000 + display.number, display.host)
  const connection = new X11Connection(socket)
  try {
    return await withTimeout((async () => {
      await connection.setup(cookie, display.screen)
      return operation(connection)
    })(), 5_000, 'X11 server did not respond')
  } finally {
    connection.close()
  }
}

/**
 * Chromium's Picture-in-Picture window is this process's only window that
 * asks to stay above others, besides the excluded app windows.
 * @param {number[]} excluded the app's own windows
 * @param {NodeJS.ProcessEnv} [environment]
 * @returns {Promise<number | null>}
 */
export function findX11PictureInPictureWindow(excluded, environment = process.env) {
  return withX11Connection(async connection => {
    const [clientList, pidAtom, stateAtom, aboveAtom] = await Promise.all(
      ['_NET_CLIENT_LIST', '_NET_WM_PID', '_NET_WM_STATE', '_NET_WM_STATE_ABOVE'].map(name => connection.internAtom(name))
    )
    // Window managers reparent windows, so ask them for the client windows.
    let windows = await connection.getProperty32(connection.root, clientList, WINDOW)
    if (windows.length === 0) windows = await connection.queryTree(connection.root)
    for (const window of windows) {
      if (excluded.includes(window)) continue
      try {
        const [pid] = await connection.getProperty32(window, pidAtom, CARDINAL)
        if (pid !== process.pid) continue
        const state = await connection.getProperty32(window, stateAtom, ATOM)
        if (state.includes(aboveAtom)) return window
      } catch {
        // The window closed while the search ran.
      }
    }
    return null
  }, environment)
}

/**
 * @param {number} window
 * @param {Electron.NativeImage} image
 * @param {NodeJS.ProcessEnv} [environment]
 */
export function setX11WindowIcon(window, image, environment = process.env) {
  return withX11Connection(async connection => {
    const iconAtom = await connection.internAtom('_NET_WM_ICON')
    await connection.changeProperty32(window, iconAtom, CARDINAL, encodeIcon(image, connection.maxRequestLength))
  }, environment)
}
