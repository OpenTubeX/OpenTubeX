// @ts-check
// The core of the native Android app, see _scripts/rspack/nativeCore.config.js.
import './shims.js'
import '../renderer/helpers/polyfills'
import '../renderer/i18n/startupLocales'
import { androidBackgroundRendererReason, isAndroidBackgroundRenderer } from '../renderer/helpers/androidBackgroundSync'
import store from '../renderer/store/index'
import { historyApi, historySlices } from './api/history.js'
import { itemsApi, itemSlices } from './api/items.js'
import { libraryApi, librarySlices } from './api/library.js'
import { groupsApi, playlistsApi, playlistSlices } from './api/playlists.js'
import { profilesApi, profileSlices } from './api/profiles.js'
import { settingsApi } from './api/settings.js'
import { shellApi } from './api/shell.js'
import { themeApi } from './api/theme.js'
import { loadArea } from './areas.js'
import { loadLibrary, start } from './boot.js'
import { installFilePicker } from './files.js'
import { defineSlices, loadSlicesWith, sliceApi } from './slices.js'
import { serve } from './transport.js'

if (isAndroidBackgroundRenderer) {
  // The periodic job and the share menu load the page while the app is closed.
  import('../renderer/startup/androidBackgroundTasks')
    .then(({ runAndroidBackgroundTasks }) => runAndroidBackgroundTasks(store, androidBackgroundRendererReason()))
} else {
  installFilePicker()
  defineSlices({
    ...historySlices,
    ...itemSlices,
    ...librarySlices,
    ...playlistSlices,
    ...profileSlices,
  })
  /** @type {Record<string, (input: any, context: { signal: AbortSignal }) => unknown>} */
  const api = {
    start,
    loadLibrary,
    ...settingsApi,
    ...shellApi,
    ...themeApi,
    ...sliceApi,
    ...groupsApi,
    ...historyApi,
    ...itemsApi,
    ...libraryApi,
    ...playlistsApi,
    ...profilesApi,
  }
  const load = (/** @type {string} */ name) => loadArea(name, api)
  loadSlicesWith(load)
  serve(api, load)
}
