import { inert } from './load-module.mjs'
import { setUpComponent } from './mount-component.mjs'

/**
 * The functions and state of App.vue, with nothing around it.
 * @param {Record<string, any>} [stand] replaces what App.vue uses or declares as `loadModule` does
 * @returns {ReturnType<typeof setUpComponent>}
 */
export function setUpApp({ window, store, ...stand } = {}) {
  return setUpComponent('src/renderer/App.vue', {
    stand: {
      window: { matchMedia: () => ({ addEventListener() {} }), addEventListener() {}, ftElectron: inert, ...window },
      store: { state: { settings: {}, tabs: {} }, getters: {}, commit() {}, subscribe: () => () => {}, ...store },
      showTutorial: { value: false },
      getThumbnailListStyles: () => ({}),
      getAndroidTelevision: async () => false,
      getAndroidAmazonWebView: async () => false,
      ...stand,
    },
  })
}
