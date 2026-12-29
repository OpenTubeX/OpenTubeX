// @ts-check
// Runs Vue components for their logic only. The WebView interface keeps the
// logic of the Watch page in components, and this app draws them with Compose,
// so the core mounts the same components on nodes that exist only in memory.
// Both apps then share one implementation, including the code from FreeTube.
import { createRenderer } from 'vue'
import i18n from '../../renderer/i18n/index'
import store from '../../renderer/store/index'

/** @typedef {{ parent: HeadlessNode | null, children: HeadlessNode[] }} HeadlessNode */

/** @returns {HeadlessNode} */
const createNode = () => ({ parent: null, children: [] })

/** @param {HeadlessNode} node */
function remove(node) {
  const siblings = node.parent?.children
  siblings?.splice(siblings.indexOf(node), 1)
  node.parent = null
}

const renderer = createRenderer(/** @type {any} */ ({
  createElement: createNode,
  createText: createNode,
  createComment: createNode,
  setText: () => {},
  setElementText: () => {},
  patchProp: () => {},
  remove,
  /**
   * @param {HeadlessNode} node
   * @param {HeadlessNode} parent
   * @param {HeadlessNode | null} anchor
   */
  insert(node, parent, anchor) {
    if (node.parent) remove(node)
    node.parent = parent
    if (anchor) parent.children.splice(parent.children.indexOf(anchor), 0, node)
    else parent.children.push(node)
  },
  parentNode: (/** @type {HeadlessNode} */ node) => node.parent,
  /** @param {HeadlessNode} node */
  nextSibling(node) {
    const siblings = node.parent?.children ?? []
    return siblings[siblings.indexOf(node) + 1] ?? null
  },
}))

/**
 * Makes a component run without its template.
 * @param {any} component compiled by `_scripts/rspack/headlessVueLoader.js`
 * @param {(bindings: Record<string, any> | null) => void} onBindings gets every
 *   binding of its `<script setup>` once it runs, and null after it unmounted
 * @param {(bindings: Record<string, any>) => unknown} [extend] adds to the
 *   component's setup, for what its child components do
 */
export function headless(component, onBindings, extend) {
  return {
    ...component,
    /**
     * @param {any} props
     * @param {any} context
     */
    setup(props, context) {
      const bindings = component.setup(props, context)
      if (extend) bindings.tools = extend(bindings)
      onBindings(bindings)
      return bindings
    },
    render: () => null,
    unmounted() {
      onBindings(null)
      component.unmounted?.call(this)
    },
  }
}

/**
 * Mounts a component with what the interface's app provides to its pages.
 * @param {any} component
 * @param {Map<any, unknown>} [provide]
 */
export function mountHeadless(component, provide = new Map()) {
  const app = renderer.createApp(component)
  // Taken before vue-i18n replaces it, as its own would end the translations of every page.
  const { unmount } = app
  app.use(store).use(i18n)
  for (const [key, value] of provide) app.provide(key, value)
  app.config.errorHandler = error => console.error('The core failed to run a page', error)
  // Components without a template miss the directives and slots that they only draw with.
  app.config.warnHandler = () => {}
  const instance = app.mount(/** @type {any} */ (createNode()))
  return { instance, unmount }
}
