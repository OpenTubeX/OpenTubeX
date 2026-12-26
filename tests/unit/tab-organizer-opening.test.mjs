import assert from 'node:assert/strict'
import test from 'node:test'
import { ref } from 'vue'
import { loadModule } from '../helpers/load-module.mjs'
import { mountPhoneTabSwitcher } from '../helpers/phone-tab-switcher.mjs'

const flush = () => new Promise(resolve => setImmediate(resolve))

async function createOrganizer () {
  const timers = new Map()
  const tab = { id: 'active', route: { fullPath: '/home' }, loadState: 'loaded' }
  const open = ref(false)
  const animations = []
  let captures = 0
  const { promise: frame, resolve: finishCapture } = Promise.withResolvers()
  const previews = await loadModule('src/renderer/tabs/capacitorTabPreviews.js', {
    isAppHidden: () => false,
    registerPluginOnce: () => ({ take: () => { captures++; return frame } }),
    clearCapacitorTabAvatars () {},
    readStoredTabImages: async () => new Map(),
    writeStoredTabImage: async () => {},
    removeStoredTabImage: async () => {},
    removeStoredTabImages: async () => {},
    clearStoredTabImages: async () => {},
    setTimeout: (callback, ms) => { timers.set(callback, ms); return callback },
    clearTimeout: callback => timers.delete(callback),
    process: { env: { IS_CAPACITOR: true } },
    document: { visibilityState: 'visible', querySelectorAll: () => [], querySelector: () => ({}), addEventListener () {}, removeEventListener () {} },
    window: new EventTarget(),
    getCapacitorTabPreviewRegion: () => ({ width: 400, top: 60, height: 740 }),
  }, { modules: { '@capacitor/core': { Capacitor: { isPluginAvailable: () => true } } } })
  previews.initializeCapacitorTabPreviews({
    getters: {
      getShowTabPreviews: true, getPresentedTab: tab, getActiveTabId: 'active', getTabs: [tab]
    }
  }, { pageSwipe: ref(null), organizerSwipeActive: ref(false), organizerPrewarming: ref(false) }, Promise.resolve(), { isTabLoading: () => false }, () => [])
  const { bindings: { openSwitcher, organizerSwipe } } = await mountPhoneTabSwitcher({
    open,
    getViewportHeight: () => 800,
    holdPageGesture: () => () => {},
    prepareForTabOrganizer: previews.prepareForTabOrganizer,
    dialogRef: { value: { dataset: {}, querySelector: () => ({ querySelector: () => ({}), getBoundingClientRect: () => ({ top: 0, bottom: 100 }), focus () {} }), closest: () => ({}) } },
    createOrganizerSwipeAnimation: () => {
      const animation = {
        progress: null,
        committed: null,
        update (value) { this.progress = value },
        async finish (commit) { this.committed = commit },
        dispose () {}
      }
      animations.push(animation)
      return animation
    },
    shouldOpenSwipedOrganizer: () => false,
    organizerSwipeProgress: () => 0,
  }, { getters: { getPresentedTabId: tab.id } })
  return {
    openSwitcher,
    organizerSwipe,
    getPreview: () => previews.getCapacitorTabPreview(tab),
    open,
    timers,
    animations,
    get captures () { return captures },
    finishCapture: () => finishCapture({ dataUrl: 'cached-page' }),
    async runBackgroundCapture () {
      for (const [callback, ms] of [...timers]) {
        if (ms === 600) { timers.delete(callback); callback() }
      }
      await flush()
    },
  }
}

for (const method of ['button', 'swipe']) {
  for (const previewState of ['missing', 'cached', 'capturing']) {
    test(`${method} opens immediately with a ${previewState} preview`, async () => {
      const organizer = await createOrganizer()
      if (previewState !== 'missing') await organizer.runBackgroundCapture()
      if (previewState === 'cached') {
        organizer.finishCapture()
        await flush()
        assert.equal(organizer.getPreview(), 'cached-page')
      }
      const captures = organizer.captures
      if (method === 'button') organizer.openSwitcher()
      else assert.equal(organizer.organizerSwipe.begin(), true)
      await flush()
      assert.equal(organizer.open.value, true, 'Opening must not wait for native screenshot completion or its timeout')
      assert.equal(organizer.captures, captures, 'Opening must reuse the last-seen preview without starting a screenshot')
      assert.equal(organizer.timers.size, 0, 'Opening must cancel scheduled background capture')
      organizer.finishCapture()
      await flush()
      assert.equal(organizer.getPreview(), previewState === 'cached' ? 'cached-page' : null,
        'A capture completing after the organizer opens must not replace the last-seen preview')
    })
  }
}
