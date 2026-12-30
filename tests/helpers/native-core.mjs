// Loads the modules of the native app's core in Node: with a document, Rspack's
// module resolution and constants, and datastores in memory. Import it before
// the modules under test.
import { readFileSync } from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { load as loadYaml } from 'js-yaml'
import { JSDOM } from 'jsdom'
import { compileScript, parse } from 'vue/compiler-sfc'

const root = new URL('../../', import.meta.url)
const file = path => new URL(path, root).href

const DEFINES = {
  IS_ELECTRON: false,
  IS_ELECTRON_MAIN: false,
  IS_CAPACITOR: true,
  IS_ANDROID: true,
  IS_IOS: false,
  IS_NATIVE: true,
  IS_NATIVE_CORE: true,
  IS_SELF_HOSTED: false,
  SUPPORTS_LOCAL_API: true,
  SELF_HOSTED_INVIDIOUS: false,
  STATIC_DATA_VERSION: false,
  LOCALE_NAMES: ['en-US'],
  LOCALE_TRANSLATION_PERCENTAGES: { 'en-US': 100 },
  AI_LOCALES: [],
  GEOLOCATION_NAMES: [],
  SHAKA_LOCALE_MAPPINGS: [],
  SHAKA_LOCALES_PREBUNDLED: [],
  SETTINGS_SEARCH_ICONS: {},
  SETTINGS_SEARCH_TAGS: {
    'Global.Ambient Mode': ['performance'],
  },
  NEW_SETTINGS: {
    showExactPublishDates: ['Settings.General Settings.Exact Publish Dates.Label'],
    watchPageLayout: ['Settings.Watch Page Layout.Customize'],
  },
}

const ALIASES = {
  '@opentubex/icons': file('src/tvos/stubs/icons.js'),
  'shaka-player': file('src/nativeCore/stubs/shaka-player.js'),
  DB_HANDLERS_ELECTRON_RENDERER_OR_WEB: file('src/datastores/handlers/web.js'),
}

const REPLACED = {
  [file('src/datastores/index.js')]: file('tests/helpers/native-core-datastores.mjs'),
  [file('src/renderer/router/index.js')]: file('src/tvos/stubs/component.js'),
  [file('src/renderer/tabs/CapacitorTabService.js')]: file('src/nativeCore/tabs/CapacitorTabService.js'),
  [file('src/renderer/tabs/TabMediaCoordinator.js')]: file('src/nativeCore/tabs/TabMediaCoordinator.js'),
  [file('src/renderer/tabs/TabNavigationService.js')]: file('src/nativeCore/tabs/TabNavigationService.js'),
  [file('src/renderer/composables/usePhoneLayout.js')]: file('src/nativeCore/composables/usePhoneLayout.js'),
  [file('src/renderer/composables/useWatchPageColumns.js')]: file('src/nativeCore/composables/useWatchPageColumns.js'),
  [file('src/renderer/composables/useScrollClamp.js')]: file('src/nativeCore/composables/useScrollClamp.js'),
}

const { window } = new JSDOM('<!doctype html><body></body>', { url: 'https://localhost/', pretendToBeVisual: true })
window.matchMedia = () => Object.assign(new window.EventTarget(), { matches: false })
window.visualViewport = new window.EventTarget()
window.document.fonts = new window.EventTarget()
window.document.getAnimations = () => []
window.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const own = new Set(['window', 'Event', 'CustomEvent', 'EventTarget', 'navigator'])
for (const name of Object.getOwnPropertyNames(window)) {
  if (own.has(name) || !(name in globalThis)) Object.defineProperty(globalThis, name, { value: name === 'window' ? window : window[name], configurable: true, writable: true })
}

// The parts of Capacitor's bridge that the app answers.
const ignore = () => {}
const PLUGINS = {
  AndroidLocalNetwork: { checkAccess: () => ({ required: false }) },
  AndroidProxy: { getConfiguration: () => ({ enabled: false }) },
  AndroidStorage: { getInstallationMarker: () => ({ marker: 'installation' }) },
  AndroidUi: { addListener: ignore, getNetworkState: ignore, setAppLocale: ignore },
  BackgroundSync: { addListener: ignore, begin: ignore, end: ignore, setEnabled: ignore, suppressNotifications: ignore },
  SecretStorage: { encrypt: ({ values }) => ({ values }), decrypt: ({ values }) => ({ values }) },
  SubscriptionRefresh: {
    addListener: ignore,
    clearLegacyNotificationChecks: ignore,
    configure: ignore,
    configureUploadNotifications: ignore,
    nextPendingResults: () => ({ results: [] }),
    readLegacyWatchedComments: () => ({ threads: [] }),
  },
}
globalThis.Capacitor = {
  PluginHeaders: Object.entries(PLUGINS).map(([name, methods]) => ({ name, methods: Object.keys(methods).map(method => ({ name: method, rtype: 'promise' })) })),
  nativePromise: async (plugin, method, options) => PLUGINS[plugin][method](options) ?? {},
}

// An app runs on, but its timers and channels must not keep a finished test alive.
globalThis.BroadcastChannel = class extends EventTarget {
  postMessage() {}
  close() {}
}
const { setTimeout: wait } = globalThis
for (const name of ['setTimeout', 'setInterval']) {
  const start = globalThis[name]
  globalThis[name] = (...args) => start(...args).unref()
}

// Some modules load what only their platform has with it
globalThis.require = createRequire(import.meta.url.replace('/tests/helpers/', '/src/datastores/'))

const shortCircuit = true

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(ALIASES, specifier)) return { url: ALIASES[specifier], shortCircuit }
    if (/^[^?]+\.(?:css|scss|svg|png|jpg|webp|woff2)(?:\?.*)?$/.test(specifier)) return { url: 'data:text/javascript,export default ""', shortCircuit }
    let resolved
    if (/^\.{1,2}(?:\/|$)/.test(specifier) && !/\.(?:m?js|cjs|json|vue)(?:\?.*)?$/.test(specifier)) {
      try {
        resolved = nextResolve(`${specifier}.js`, context)
      } catch {
        resolved = nextResolve(`${specifier}/index.js`, context)
      }
    } else {
      resolved = nextResolve(specifier, context)
    }
    return Object.hasOwn(REPLACED, resolved.url) && !context.parentURL?.endsWith('native-core-datastores.mjs')
      ? { url: REPLACED[resolved.url], shortCircuit }
      : resolved
  },
  load(url, context, nextLoad) {
    if (!url.startsWith(root.href) || url.includes('/node_modules/')) return nextLoad(url, context)
    const path = fileURLToPath(url.replace(/\?.*$/, ''))
    if (path.endsWith('.json')) {
      const source = `const json = ${readFileSync(path, 'utf8')}\nexport default json\nexport const { version } = json`
      return { format: 'module', source, shortCircuit }
    }
    if (path.endsWith('.vue') && !url.endsWith('?headless')) return { format: 'module', source: 'export default {}', shortCircuit }
    let source = readFileSync(path, 'utf8')
    if (path.endsWith('.vue')) {
      const { descriptor } = parse(source, { filename: path })
      source = compileScript(descriptor, { id: 'headless', inlineTemplate: false }).content
    } else if (!path.includes('/src/')) {
      return nextLoad(url, context)
    }
    source = source.replace(/\bprocess\.env\.([A-Z_]+)\b/g, (match, name) => Object.hasOwn(DEFINES, name) ? `(${JSON.stringify(DEFINES[name])})` : match)
    return { format: 'module', source, shortCircuit }
  },
})

/**
 * Serves the given parts of the core's API to a test, as the app's bridge does,
 * or without any the whole core, which loads its parts as they are needed.
 * @param {Record<string, Function>[]} apis
 */
export async function connectNativeCore(...apis) {
  const { serve } = await import('../../src/nativeCore/transport.js')
  const { sliceApi } = await import('../../src/nativeCore/slices.js')
  const { default: i18n } = await import('../../src/renderer/i18n/index.js')
  i18n.global.setLocaleMessage('en-US', loadYaml(readFileSync(new URL('static/locales/en-US.yaml', root), 'utf8')))
  const events = []
  const calls = new Map()
  let nextId = 1
  if (apis.length > 0) serve(Object.assign({}, sliceApi, ...apis))
  else await import('../../src/nativeCore/index.js')
  const port = {
    onmessage: null,
    postMessage(text) {
      const message = JSON.parse(text)
      if (message.event) {
        events.push(message)
        return
      }
      const { resolve, reject } = calls.get(message.id)
      calls.delete(message.id)
      if (message.error) reject(Object.assign(new Error(message.error.message), message.error))
      else resolve(message.result)
    },
  }
  window.dispatchEvent(Object.assign(new window.Event('message'), { data: 'opentubex-core', ports: [port] }))

  return {
    /** What the core told the app, oldest first. */
    events,
    call: (method, input = {}) => new Promise((resolve, reject) => {
      const id = nextId++
      calls.set(id, { resolve, reject })
      port.onmessage({ data: JSON.stringify({ id, method, input }) })
    }),
  }
}

/**
 * Waits for something that no event announces.
 * @template T
 * @param {() => T} check
 * @returns {Promise<NonNullable<T>>}
 */
export async function until(check, timeout = 5000) {
  const end = performance.now() + timeout
  for (;;) {
    const value = check()
    if (value) return value
    if (performance.now() > end) throw new Error(`Timed out waiting for ${check}`)
    await new Promise(resolve => wait(resolve, 5))
  }
}
