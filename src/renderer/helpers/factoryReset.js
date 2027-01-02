import { factoryResetNativeApp } from './androidStorage'
import { AI_SLOP_LIST_DATABASE } from './aiSlopList'
import { readStored } from './deviceStorage.js'

// Any tab finishes the reset, also after the one that started it closed.
const PENDING_KEY = 'opentubex-factory-reset'

// Where the web build keeps its data. Other apps on the same origin keep theirs.
const DATABASES = ['opentubex-subscription-cache', 'opentubex-watch-queue', AI_SLOP_LIST_DATABASE, 'NeDB']
// The library and the language models in the origin private file system
const DIRECTORIES = ['opentubex-library', 'translation']

/**
 * Deletes everything the app stores on this device. The desktop app restarts
 * and the web page reloads, while the mobile apps close, as they cannot start
 * themselves again. Data on a sync server stays.
 */
export async function factoryReset() {
  if (process.env.IS_ELECTRON) {
    if (!await window.ftElectron.storage.factoryReset()) throw new Error('Factory reset request was rejected')
  } else if (process.env.IS_CAPACITOR) {
    await factoryResetNativeApp()
  } else {
    // This page still has its databases open and could save again, so the next one deletes them.
    localStorage.setItem(PENDING_KEY, '')
    history.replaceState(null, '', location.pathname)
    location.reload()
  }
}

/** Whether an earlier web page asked for a reset, which has to finish before the app starts. */
export function isBrowserFactoryResetPending() {
  return readStored(PENDING_KEY) !== null
}

function deleteDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name)
    request.onsuccess = resolve
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error(`Another tab has the database ${name} open`))
  })
}

async function eraseBrowserData() {
  // Another tab can finish the reset while this one waits for the library.
  if (!isBrowserFactoryResetPending()) return
  const root = await navigator.storage.getDirectory()
  await Promise.all(DIRECTORIES.map(name => root.removeEntry(name, { recursive: true }).catch(error => {
    if (error.name !== 'NotFoundError') throw error
  })))
  await Promise.all(DATABASES.map(deleteDatabase))
  // Last, as it ends the reset. The keys are too many to list, and some depend on the library.
  localStorage.clear()
}

/**
 * Deletes the web app's data and starts it again. After a failure, the request
 * stays, so that reloading the page tries again.
 */
export async function finishBrowserFactoryReset() {
  // The previous page's library worker holds this lock until it ends, see src/datastores/sqliteWorker.js
  await navigator.locks.request('opentubex-library', { signal: AbortSignal.timeout(10_000) }, eraseBrowserData)
  sessionStorage.clear()
  location.reload()
}
