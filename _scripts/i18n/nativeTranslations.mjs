import { readFileSync } from 'node:fs'
import { load } from 'js-yaml'

// Native strings outside the renderer (permission prompts, home screen widgets) reuse the
// human translations, falling back to the AI overlays.
export const root = new URL('../../', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8')

export const locales = JSON.parse(read('static/locales/activeLocales.json'))

export function loadTranslator(locale) {
  const human = load(read(`static/locales/${locale}.yaml`))
  // en-GB has no AI overlay and falls back to en-US
  const overlay = locale === 'en-GB' ? 'en-US' : `ai/${locale}`
  let fallback = {}
  try { fallback = load(read(`static/locales/${overlay}.yaml`)) ?? {} } catch (error) { if (error.code !== 'ENOENT') throw error }
  return (...path) => {
    const message = path.reduce((value, key) => value?.[key], human) || path.reduce((value, key) => value?.[key], fallback)
    if (!message) throw new Error(`Missing ${path.join(' > ')} translation: ${locale}`)
    return message
  }
}

// Android resource names mapped to their keys under "Home Widgets".
export const homeWidgetStrings = {
  widget_continue_watching_name: 'Continue Watching',
  widget_continue_watching_description: 'Continue Watching Description',
  widget_continue_watching_empty: 'Continue Watching Empty',
  widget_quick_access_name: 'Quick Access',
  widget_quick_access_description: 'Quick Access Description',
  widget_quick_access_choose: 'Choose Pages',
  widget_quick_access_pages: 'Pages',
  widget_search: 'Search',
  widget_subscriptions: 'Subscriptions',
  widget_watch_later: 'Watch Later',
  widget_history: 'History',
  widget_playlists: 'Playlists',
  widget_downloads: 'Downloads',
  widget_watch_time_name: 'Watch Time',
  widget_watch_time_description: 'Watch Time Description',
  widget_today: 'Today',
  widget_last_7_days: 'Last 7 Days',
  widget_recent_downloads_name: 'Recent Downloads',
  widget_recent_downloads_description: 'Recent Downloads Description',
  widget_recent_downloads_empty: 'Recent Downloads Empty'
}

// Android resource names mapped to their keys under "Share Menu". The iOS
// share extension uses all of them.
export const shareMenuStrings = {
  share_save_to_favorites: 'Save to Favorites',
  share_save_to_watch_later: 'Save to Watch Later',
  share_save_to_playlist: 'Save to Playlist',
  share_add_to_queue: 'Add to Queue',
  share_download: 'Download'
}

// Keys under "Share Menu" that the iOS share extension shows. It uses the en-US
// messages as its keys, like the widgets.
export const shareExtensionStrings = [
  'Save to Favorites',
  'Save to Playlist',
  'Save to Named Playlist',
  'Add to Queue',
  'Download',
  'Open',
  'Cancel',
  'No Link',
  'Queued'
]

// Android resource names mapped to their keys under "App Lock".
export const appLockStrings = {
  app_lock_locked: 'Locked',
  app_lock_unlock: 'Unlock',
  app_lock_prompt_title: 'Prompt Title'
}

// Android resource names mapped to top-level keys. The outdated WebView
// warning appears before the renderer starts, see OutdatedWebView.java.
export const outdatedWebViewStrings = {
  outdated_webview_message: 'Outdated WebView',
  outdated_webview_update: 'Update WebView',
  outdated_webview_dismiss: 'Dismiss'
}

// What the bridge app in android/youtube-bridge shows once OpenTubeX is gone.
export const youTubeBridgeStrings = {
  app_missing: 'Install OpenTubeX'
}
