// What a device keeps in localStorage. Site storage can be blocked, full, or
// hold corrupt values, none of which may stop the app or lose what it shows.

/** @param {string} key */
export function readStored(key) {
  try {
    return localStorage.getItem(key)
  } catch (error) {
    console.error(`Failed to read ${key}`, error)
    return null
  }
}

/**
 * @param {string} key
 * @returns {any} `null` without a readable value
 */
export function readStoredJson(key) {
  try {
    return JSON.parse(readStored(key))
  } catch (error) {
    console.error(`Failed to parse ${key}`, error)
    return null
  }
}

/**
 * @param {string} key
 * @param {string | null} value `null` removes the key
 */
export function writeStored(key, value) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch (error) {
    console.error(`Failed to save ${key}`, error)
  }
}
