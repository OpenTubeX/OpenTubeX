import { loadModule } from './load-module.mjs'

const addListener = async () => ({ remove() {} })
const initialize = async () => () => {}

/**
 * The mobile apps' native integrations with plugins that never call back.
 * @param {Partial<Parameters<typeof import('../../src/renderer/composables/useCapacitorIntegrations.js').useCapacitorIntegrations>[0]>} options
 * @param {Record<string, any>} [stand] replaces imports and globals as `loadModule` does
 */
export async function loadCapacitorIntegrations(options, stand = {}) {
  const { useCapacitorIntegrations } = await loadModule('src/renderer/composables/useCapacitorIntegrations.js', {
    Capacitor: { getPlatform: () => 'android' },
    AppShortcuts: { addListener, set: async () => {} },
    initializeAndroidBack: initialize,
    initializeCapacitorLiveReminderActions: initialize,
    addAndroidMediaSessionActionListener: initialize,
    addAudioOutputLostListener: initialize,
    syncHomeWidgets: () => () => {},
    whenStartupSplashHidden: callback => callback(),
    supportsYtDlp: true,
    setAndroidAppActive() {},
    setAndroidAppVisible() {},
    onBeforeUnmount() {},
    ...stand,
    CapacitorApp: { addListener, getState: async () => ({ isActive: true }), getLaunchUrl: async () => null, ...stand.CapacitorApp },
  }, { reuse: true })
  return useCapacitorIntegrations({ t: key => key, ...options })
}
