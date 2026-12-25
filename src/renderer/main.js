import './helpers/polyfills'
import './helpers/relativeColorPolyfill'
import './helpers/oklchLightnessScale'
import './helpers/highlightInheritance'
import './helpers/popoverPolyfill'
import './i18n/startupLocales'
import { supportsYtDlp } from './helpers/ytDlpCapabilities'
import { createApp } from 'vue'
import { installNetworkFetch } from './helpers/networkRecovery'
import { initializeIpBlockRecoveryRun } from './helpers/ipBlockRecoveryRun'
import i18n from './i18n/index'
import router, { preloadResolvedRoute } from './router/index'
import store from './store/index'
import { settingWritesSettled } from './store/modules/settings'
import { DBProfileHandlers, DBSettingHandlers, DBSubscriptionCacheHandlers } from '../datastores/handlers/index'
import App from './App.vue'
import { initializeTabNavigationService } from './tabs/TabNavigationService'
import { installViewTransitions } from './helpers/viewTransitions'
import { installTitleTooltips } from './helpers/titleTooltips'
import { initializeAppScrollbars, overlayScrollbarsDirective } from './helpers/overlayScrollbars'
import { whenStartupSplashHidden } from './helpers/startupSplash'
import { observeAndroidNetworkState } from './helpers/androidUi'
import './helpers/reducedTransparency'
import './helpers/iosBoldText'
import { AVOIDS_CONTENT_VISIBILITY } from './helpers/rendered'
import { setNetworkState } from './helpers/player/networkQualityLimit'
import { isPageCovered } from './helpers/player/fullWindowPage'
import { androidBackgroundRendererReason, isAndroidBackgroundRenderer } from './helpers/androidBackgroundSync'
// import the styles
import './helpers/overlayScrollbars.css'
import './helpers/scrollFade.css'
import './helpers/anchoredPosition.css'
import './helpers/titleTooltips.css'
import './helpers/gridReorder.css'
import './helpers/panelMenu.css'

import { FtIcon, FtIconLayers } from './icons/iconComponents'
import { preloadStartupIconPack } from './icons/iconPackState'
import { bufferYtDlpDownloadEvents } from './startup/ytDlpDownloadEvents'
import { finishBrowserFactoryReset, isBrowserFactoryResetPending } from './helpers/factoryReset'

// Before the first render, so no page is ever hidden with content-visibility there.
if (AVOIDS_CONTENT_VISIBILITY) document.documentElement.classList.add('noContentVisibility')
// Any running animation keeps a mobile WebView drawing at the display's refresh
// rate, so loading animations there stop after a few seconds. The web build can
// run in a phone browser too. Electron on desktop keeps them looping.
if (!process.env.IS_ELECTRON) document.documentElement.classList.add('limitLoadingMotion')

installNetworkFetch({
  checkInternet: true,
  // Load the persisted privacy choice before sending the first probe.
  internetChecksEnabled: false,
  corsDisabled: process.env.IS_ELECTRON,
  getRequestError: process.env.IS_ELECTRON ? url => window.ftElectron.getRequestError(url) : undefined
})
initializeIpBlockRecoveryRun()

const app = createApp(App)

app.config.performance = process.env.NODE_ENV === 'development'

app
  .component('FtIcon', FtIcon)
  .component('FtIconLayers', FtIconLayers)
  .directive('overlay-scrollbars', overlayScrollbarsDirective)

  .use(router)
  .use(store)
  .use(i18n)

installViewTransitions(router, { preloadRoute: preloadResolvedRoute })
installTitleTooltips()

const tabNavigation = initializeTabNavigationService(router, store, { preloadRoute: preloadResolvedRoute })

if (isAndroidBackgroundRenderer) {
  // Loaded only here, as its datastore import would load NeDB at startup,
  // which throws in the desktop app.
  import('./startup/androidBackgroundTasks').then(({ runAndroidBackgroundTasks }) => runAndroidBackgroundTasks(store, androidBackgroundRendererReason()))
} else if (!process.env.IS_NATIVE && isBrowserFactoryResetPending()) {
  finishBrowserFactoryReset().catch(error => {
    console.error('Could not finish the factory reset:', error)
    return showStorageScreen({ error })
  })
} else {
  startApp()
}

let mounted = false

/**
 * Shows why the library cannot be used, without reading or writing app storage.
 * @param {{ inUseElsewhere?: boolean, error?: Error }} [props]
 */
async function showStorageScreen(props) {
  // Use the system locale. A failed locale or region request must not keep the screen hidden.
  await store.dispatch('triggerCurrentLocaleSideEffects', 'system').catch(console.error)
  const { setIconPack } = await import('./icons/iconPackState')
  await setIconPack('material')
  const { default: StorageStartupError } = await import('./components/StorageStartupError/StorageStartupError.vue')
  createApp(StorageStartupError, props).use(i18n).mount('#app')
  document.getElementById('startup-splash')?.remove()
  document.getElementById('app')?.removeAttribute('inert')
}

function startApp() {
  // v0.30.2 and older kept avatars here, by the IDs of the opened videos
  try {
    localStorage.removeItem('channelThumbnailCache')
    localStorage.removeItem('videoAvatarCache')
  } catch {}
  // On Android, open the native SQLite datastores FIRST so inspectAll and the
  // initial settings/profiles/seenMarks queries lead Capacitor's bridge queue.
  const androidDatastoresReady = process.env.IS_ANDROID
    ? import('../datastores/index').then(({ waitForDatastores }) => {
        return waitForDatastores().then(async () => {
          DBSettingHandlers.prefetchStartupSettings?.()
          DBProfileHandlers.prefetchAll?.()
          DBSettingHandlers.prefetchSeenMarks?.()
          // Let SqliteDatastore._exclusive dispatch the prefetched native queries
          // across the bridge before app.mount() blocks the main thread.
          await Promise.resolve()
          await Promise.resolve()
        })
      })
    : null
  // The subscription cache is the other large read before the app shows. It
  // needs neither the settings nor the profiles, and IndexedDB reads the compact
  // startup snapshot while the native datastores read theirs.
  if (process.env.IS_CAPACITOR) {
    if (typeof DBSubscriptionCacheHandlers.prefetchStartupSnapshot === 'function') {
      DBSubscriptionCacheHandlers.prefetchStartupSnapshot()
    } else {
      DBSubscriptionCacheHandlers.prefetchAll()
    }
  }

  // Start loading the remembered icon pack and initial route chunk immediately
  // so they overlap with datastore opens instead of waiting for settings/tabs.
  preloadStartupIconPack()
  if (process.env.IS_CAPACITOR) {
    try {
      const savedSession = JSON.parse(localStorage.getItem('opentubex-capacitor-tabs'))
      const activeTab = savedSession?.tabs?.find(tab => tab.id === savedSession.activeTabId) ?? savedSession?.tabs?.[0]
      const initialFullPath = activeTab?.route?.fullPath
      if (typeof initialFullPath === 'string' && initialFullPath.startsWith('/')) {
        preloadResolvedRoute(router.resolve(initialFullPath)).catch(() => {})
      }
    } catch {}
  }

  // A restored Watch page picks its starting quality once its video loaded,
  // which takes longer than this answer. Ask after the startup datastore reads,
  // which lead the native bridge's queue.
  const observeNetworkState = () => {
    observeAndroidNetworkState(setNetworkState).catch(error => {
      console.error('Failed to observe metered and roaming networks:', error)
    })
  }
  if (androidDatastoresReady) androidDatastoresReady.then(observeNetworkState, observeNetworkState)
  else observeNetworkState()

  Promise.all([
    router.isReady(),
  ]).then(async () => {
    // The web app's library lives in browser storage, which can be unavailable
    // (plain http:// addresses) or held by another tab.
    if (process.env.IS_ANDROID || !process.env.IS_NATIVE) {
      try {
        if (!process.env.IS_CAPACITOR) {
          // A new tab takes the library over from the tab that has it.
          const { libraryInUseElsewhere, onLibraryTakenOver } = await import('../datastores/libraryHandover')
          if (await libraryInUseElsewhere()) {
            await showStorageScreen({ inUseElsewhere: true })
            return
          }
          // Pages save their progress on beforeunload, while their player is
          // still there. Unmounting stops the rest before the library closes.
          onLibraryTakenOver(async () => {
            if (mounted) {
              window.dispatchEvent(new Event('beforeunload'))
              app.unmount()
            }
            // A setting can wait for other work, such as loading an icon pack, before it's saved.
            const timedOut = new Promise(resolve => setTimeout(() => resolve(true), 3000))
            for (let pending = settingWritesSettled(); pending; pending = settingWritesSettled()) {
              if (await Promise.race([pending.then(() => false, () => false), timedOut])) break
            }
          })
        }
        if (androidDatastoresReady) {
          await androidDatastoresReady
        } else {
          const { waitForDatastores } = await import('../datastores/index')
          await waitForDatastores()
        }
      } catch (error) {
        console.error('App storage is unavailable:', error)
        await showStorageScreen({ error })
        return
      }
    }
    mounted = true
    app.mount('#app')
    initializeAppScrollbars({ useNativePageScrollbar: process.env.IS_CAPACITOR })
  })
}

// to avoid accessing electron api from web app build
if (process.env.IS_ELECTRON) {
  window.ftElectron.handleShowSettingsWindow((view, toggle) => {
    const settingsWindowOpen = store.getters.getSettingsWindowOpen &&
      !['about', 'downloads'].includes(store.getters.getSettingsWindowView)
    if (toggle && settingsWindowOpen && !isPageCovered()) {
      store.dispatch('hideSettingsWindow')
    } else {
      store.dispatch('showSettingsWindow', view)
    }
  })

  window.ftElectron.handleChangeView((route, tabId) => {
    const targetTabId = tabId ?? store.getters.getActiveTabId
    if (route && targetTabId) {
      tabNavigation.push(targetTabId, route)
    }
  })

  window.ftElectron.tabs.onGoHistory(({ tabId, offset }) => {
    tabNavigation.go(tabId, offset)
  })
}

if (supportsYtDlp && !isAndroidBackgroundRenderer) {
  const loadDownloads = () => {
    import('./startup/ytDlpDownloads')
      .then(({ startYtDlpDownloads }) => startYtDlpDownloads(store, i18n))
      .catch(error => console.warn('Could not load download history', error))
  }
  bufferYtDlpDownloadEvents()
  if (process.env.IS_CAPACITOR) {
    whenStartupSplashHidden(loadDownloads)
  } else {
    loadDownloads()
  }
}
