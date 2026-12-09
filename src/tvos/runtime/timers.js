// @ts-check
import { native } from './native.js'

/** @type {Map<number, number>} the native timer of each timer ID */
const timers = new Map()
let nextTimerId = 1

/**
 * @param {Function | string} callback
 * @param {number} [delay]
 * @param {any[]} args
 */
export function setTimeout(callback, delay = 0, ...args) {
  const id = nextTimerId++
  schedule(id, callback, delay, args, false)
  return id
}

/**
 * @param {Function | string} callback
 * @param {number} [delay]
 * @param {any[]} args
 */
export function setInterval(callback, delay = 0, ...args) {
  const id = nextTimerId++
  schedule(id, callback, delay, args, true)
  return id
}

/** @param {number | undefined} id */
export function clearTimeout(id) {
  if (id === undefined || !timers.has(id)) return
  native.clearTimer(/** @type {number} */ (timers.get(id)))
  timers.delete(id)
}

export const clearInterval = clearTimeout

/** @param {() => void} callback */
export function queueMicrotask(callback) {
  Promise.resolve().then(callback).catch(error => console.error(error))
}

/**
 * @param {number} id
 * @param {Function | string} callback
 * @param {number} delay
 * @param {any[]} args
 * @param {boolean} repeat
 */
function schedule(id, callback, delay, args, repeat) {
  if (typeof callback !== 'function') throw new TypeError('Timer callbacks must be functions')
  const milliseconds = Math.max(0, Number(delay) || 0)
  timers.set(id, native.setTimer(milliseconds, () => {
    if (!timers.has(id)) return
    if (repeat) schedule(id, callback, milliseconds, args, true)
    else timers.delete(id)
    try {
      callback(...args)
    } catch (error) {
      console.error(error)
    }
  }))
}
