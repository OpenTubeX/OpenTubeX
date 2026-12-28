import { createRenderer, h, ref, shallowReactive } from 'vue'

import { inert, loadModule } from './load-module.mjs'

const { createApp } = createRenderer({
  createComment: () => ({}),
  insert() {},
  remove() {},
  parentNode: () => null,
  nextSibling: () => null,
})

const useI18n = () => ({ t: key => key, locale: ref('en-US') })

/** Props with their types and defaults, but without checks that warn about the ones a test leaves out. */
function withoutChecks(props) {
  if (!props || Array.isArray(props)) return props
  return Object.fromEntries(Object.entries(props).map(([name, options]) => (
    [name, options?.type ? { ...options, required: false, validator: undefined } : options]
  )))
}

/** Runs a component's `setup()` with watchers and lifecycle hooks, but renders nothing. */
function mount(component, props = {}, provide = {}) {
  const mountedProps = shallowReactive({ ...props })
  let bindings
  const mounted = {
    ...component,
    props: withoutChecks(component.props),
    setup(componentProps, context) {
      bindings = component.setup(componentProps, context)
      return () => null
    },
  }
  const app = createApp({ render: () => h(mounted, mountedProps) })
  for (const key of Reflect.ownKeys(provide)) app.provide(key, provide[key])
  // A test provides only what it needs.
  app.config.warnHandler = (message, _instance, trace) => { if (!message.startsWith('injection ')) console.warn(`[Vue warn]: ${message}${trace}`) }
  app.mount({})
  let isMounted = true
  return {
    props: mountedProps,
    bindings,
    unmount() {
      if (isMounted) app.unmount()
      isMounted = false
    },
  }
}

/**
 * Mounts a component without rendering its template, so its watchers and
 * lifecycle hooks run as they do in the app. The composables and components it
 * uses don't run unless the test provides them. Translations are their keys.
 * @param {string} path of the `.vue` file relative to the repository root
 * @param {object} options
 * @param {Record<string, any>} [options.props] also listeners, such as `onClose`
 * @param {Record<string, any>} [options.stand] replaces imports and globals as `loadModule` does
 * @param {Record<string, any>} [options.provide]
 * @param {Parameters<typeof loadModule>[2]} [options.load]
 * @returns the props, which can change, the bindings of its `<script setup>`, and `unmount()`
 */
export async function mountComponent(path, { props, stand, provide, load } = {}) {
  const { default: component } = await loadModule(path, { useI18n, ...stand }, { composables: false, reuse: true, ...load, optional: ['useI18n', ...load?.optional ?? []] })
  return mount(component, props, provide)
}

const inactive = Object.fromEntries([
  'onActivated', 'onBeforeUnmount', 'onDeactivated', 'onMounted', 'onUnmounted', 'onUpdated', 'watch', 'watchEffect',
  'IntersectionObserver', 'MutationObserver', 'ResizeObserver',
].map(name => [name, function () {}]))

/**
 * Runs a component's `<script setup>` for its functions and computed
 * properties, without its watchers and lifecycle hooks and without the code
 * that it imports. What `stand` doesn't provide of that does nothing.
 * @param {string} path of the `.vue` file relative to the repository root
 * @param {Omit<Parameters<typeof mountComponent>[1], 'provide'>} options as for `mountComponent`
 * @returns {Promise<Record<string, any>>} the bindings of its `<script setup>`
 */
export async function setUpComponent(path, { props, stand, load } = {}) {
  const defaults = { ...inactive, document: inert, store: { getters: {} } }
  const { bindings } = await mountComponent(path, {
    props,
    stand: { ...defaults, ...stand },
    load: { shallow: true, ...load, optional: Object.keys(defaults) },
  })
  return bindings
}

/**
 * Runs a composable as `setUpComponent` runs a component.
 * @param {string} path of its module, which has the same name, relative to the repository root
 * @param {Omit<Parameters<typeof mountComponent>[1], 'props' | 'provide'>} options as for `mountComponent`
 * @returns {Promise<Record<string, any>>} all of its bindings
 */
export async function setUpComposable(path, { stand, load } = {}) {
  const defaults = { i18n: { global: (stand?.useI18n ?? useI18n)() }, useI18n, ...inactive, document: inert, store: { getters: {} } }
  const module = await loadModule(path, { ...defaults, ...stand }, { shallow: true, composables: false, reuse: true, ...load, optional: Object.keys(defaults) })
  return mountComposable(module[/(\w+)\.js$/.exec(path)[1]]).bindings
}

/**
 * Calls a composable in a component of its own.
 * @template T
 * @param {() => T} run
 * @param {Record<string | symbol, any>} [provide]
 * @returns {{ bindings: T, unmount: () => void }}
 */
export function mountComposable(run, provide) {
  return mount({ setup: run }, {}, provide)
}
