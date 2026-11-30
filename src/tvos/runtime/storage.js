// @ts-check
// localStorage, kept in a file of the app, and sessionStorage, kept until the app quits.

import { native } from './native.js'

const LOCAL_STORAGE_FILE = 'localStorage.json'

export class Storage {
  /** @param {(() => void) | null} onChange */
  constructor(onChange = null) {
    /** @type {Map<string, string>} */
    this._items = new Map()
    this._onChange = onChange
  }

  get length() {
    return this._items.size
  }

  /** @param {number} index */
  key(index) {
    return [...this._items.keys()][index] ?? null
  }

  /** @param {string} key */
  getItem(key) {
    return this._items.get(String(key)) ?? null
  }

  /**
   * @param {string} key
   * @param {string} value
   */
  setItem(key, value) {
    this._items.set(String(key), String(value))
    this._onChange?.()
  }

  /** @param {string} key */
  removeItem(key) {
    if (this._items.delete(String(key))) this._onChange?.()
  }

  clear() {
    this._items.clear()
    this._onChange?.()
  }
}

let saveScheduled = false

export const localStorage = new Storage(() => {
  if (saveScheduled) return
  saveScheduled = true
  Promise.resolve().then(() => {
    saveScheduled = false
    native.writeFile(LOCAL_STORAGE_FILE, JSON.stringify(Object.fromEntries(localStorage._items)))
  })
})

try {
  const saved = native.readFile(LOCAL_STORAGE_FILE)
  if (saved) {
    for (const [key, value] of Object.entries(JSON.parse(saved))) localStorage._items.set(key, String(value))
  }
} catch (error) {
  native.log('error', `Could not read localStorage: ${error}`)
}

export const sessionStorage = new Storage()
