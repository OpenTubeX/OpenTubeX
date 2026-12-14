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
