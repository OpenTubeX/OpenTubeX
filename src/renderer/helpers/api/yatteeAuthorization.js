// Kept apart from yattee.js, whose description links load Autolinker, because
// the settings store needs it before the app starts.

/**
 * @param {string} username
 * @param {string} password
 * @returns {string | null}
 */
export function createYatteeAuthorization(username, password) {
  if (!username && !password) return null

  const bytes = new TextEncoder().encode(`${username}:${password}`)
  return `Basic ${btoa(String.fromCharCode(...bytes))}`
}
