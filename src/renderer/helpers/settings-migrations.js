export function migrateSyncServerUrl(value) {
  if (typeof value !== 'string') return value
  try {
    const url = new URL(value)
    if (url.origin === 'https://sync.d3sox.me' &&
        url.pathname === '/' && !url.search && !url.hash &&
        !url.username && !url.password) {
      return 'https://sync.opentubex.org'
    }
  } catch {
    // Leave custom or invalid settings untouched.
  }
  return value
}

/**
 * Sign-ins from before the sign-in ID lack one, which the ratings and
 * syncs made with the account need, so they get one.
 * @param {unknown} value the `youTubeAccount` setting
 */
export function migrateYouTubeAccount(value) {
  if (typeof value?.credentials?.refresh_token !== 'string' || typeof value.signInId === 'string') return value
  return { ...value, signInId: crypto.randomUUID() }
}
