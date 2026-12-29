// @ts-check
// Refreshes the list of Invidious instances that comes with the app, once a
// random one of them serves requests, including when a setting makes it do so.
import store from '../renderer/store/index'

const usesRandomInstance = () => {
  const { backendPreference, backendFallback } = store.state.settings
  // Yattee requests go to its own server, never to a random instance.
  return store.getters.getDefaultInvidiousInstance === '' &&
    (backendPreference === 'invidious' || (backendPreference === 'local' && backendFallback))
}

let refreshed = false

/** @param {boolean} needed */
async function refreshInstances(needed) {
  if (!needed || refreshed) return
  refreshed = true
  const previous = store.getters.getCurrentInvidiousInstance
  await store.dispatch('fetchInvidiousInstances')
  // An instance chosen while the list loaded stays.
  if (store.getters.getDefaultInvidiousInstance === '' && store.getters.getCurrentInvidiousInstance === previous) {
    await store.dispatch('setRandomCurrentInvidiousInstance')
  }
}

export function keepInstancesFresh() {
  store.watch(usesRandomInstance, needed => {
    refreshInstances(needed).catch(error => console.error('Failed to refresh the Invidious instances', error))
  }, { immediate: true })
}
