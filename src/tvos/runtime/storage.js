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
// Set when the saved file could not be read, so that this session does not replace it
let keepSavedFile = false

export const localStorage = new Storage(() => {
  if (saveScheduled || keepSavedFile) return
  saveScheduled = true
  Promise.resolve().then(() => {
    saveScheduled = false
    native.writeFile(LOCAL_STORAGE_FILE, JSON.stringify(Object.fromEntries(localStorage._items)))
  })
})

/** @type {string | null} */
let saved = null
try {
  saved = native.readFile(LOCAL_STORAGE_FILE)
} catch (error) {
  // The file may still hold the items, which a later start can read.
  keepSavedFile = true
  native.log('error', `Could not read localStorage: ${error}`)
}
if (saved) {
  try {
    for (const [key, value] of Object.entries(JSON.parse(saved))) localStorage._items.set(key, String(value))
  } catch (error) {
    // The items of an unreadable file stay in a copy, and this session starts empty.
    localStorage._items.clear()
    try {
      native.writeFile(`${LOCAL_STORAGE_FILE}.unreadable`, saved)
      native.log('error', `Could not read localStorage, kept as ${LOCAL_STORAGE_FILE}.unreadable: ${error}`)
    } catch (backupError) {
      keepSavedFile = true
      native.log('error', `Could not read localStorage, left ${LOCAL_STORAGE_FILE} in place: ${error}; the copy failed: ${backupError}`)
    }
  }
}

export const sessionStorage = new Storage()
