// @ts-check
// An inert document. Shared modules that the core loads touch the DOM while
// they load, for styles, listeners and media queries; the tvOS app draws its
// interface natively, so nothing here renders.

import { DOMException, EventTarget } from './events.js'

class ClassList {
  constructor() {
    /** @type {Set<string>} */
    this._names = new Set()
  }

  /** @param {string[]} names */
  add(...names) { for (const name of names) this._names.add(name) }
  /** @param {string[]} names */
  remove(...names) { for (const name of names) this._names.delete(name) }
  /** @param {string} name */
  contains(name) { return this._names.has(name) }

  /**
   * @param {string} name
   * @param {boolean} [force]
   */
  toggle(name, force) {
    const add = force ?? !this._names.has(name)
    if (add) this._names.add(name)
    else this._names.delete(name)
    return add
  }

  /**
   * @param {string} oldName
   * @param {string} newName
   */
  replace(oldName, newName) {
    if (!this._names.delete(oldName)) return false
    this._names.add(newName)
    return true
  }

  get length() { return this._names.size }
  get value() { return [...this._names].join(' ') }
  [Symbol.iterator]() { return this._names.values() }
}

class Style {
  /**
   * @param {string} name
   * @param {string} value
   */
  setProperty(name, value) { this[name] = value }
  /** @param {string} name */
  getPropertyValue(name) { return this[name] ?? '' }
  /** @param {string} name */
  removeProperty(name) { delete this[name] }
}

export class Node extends EventTarget {
  constructor() {
    super()
    /** @type {Node[]} */
    this.childNodes = []
    /** @type {Node | null} */
    this.parentNode = null
    this.textContent = ''
  }

  get firstChild() { return this.childNodes[0] ?? null }
  get parentElement() { return this.parentNode }
  get isConnected() { return false }

  /** @param {Node} child */
  appendChild(child) {
    return this.insertBefore(child, null)
  }

  /** @param {Node[]} children */
  append(...children) {
    for (const child of children) if (child instanceof Node) this.appendChild(child)
  }

  /** @param {Node[]} children */
  prepend(...children) {
    for (const child of children.reverse()) if (child instanceof Node) this.insertBefore(child, this.firstChild)
  }

  /**
   * @param {Node} child
   * @param {Node | null} reference
   */
  insertBefore(child, reference) {
    if (child.contains(this)) throw new DOMException('A node cannot be inserted into itself', 'HierarchyRequestError')
    if (reference && reference.parentNode !== this) throw new DOMException('The reference is not a child of this node', 'NotFoundError')
    // Inserting a node before itself keeps it where it is.
    if (reference === child) reference = this.childNodes[this.childNodes.indexOf(child) + 1] ?? null
    // A node has one parent, so it leaves its current one.
    child.parentNode?.removeChild(child)
    const index = reference ? this.childNodes.indexOf(reference) : -1
    child.parentNode = this
    if (index === -1) this.childNodes.push(child)
    else this.childNodes.splice(index, 0, child)
    return child
  }

  /** @param {Node} child */
  removeChild(child) {
    const index = this.childNodes.indexOf(child)
    if (index === -1) throw new DOMException('The node is not a child of this node', 'NotFoundError')
    this.childNodes.splice(index, 1)
    child.parentNode = null
    return child
  }

  remove() {
    this.parentNode?.removeChild(this)
  }

  /** @param {Node} other */
  contains(other) {
    for (let node = /** @type {Node | null} */ (other); node; node = node.parentNode) {
      if (node === this) return true
    }
    return false
  }
}

export class Element extends Node {
  /** @param {string} tagName */
  constructor(tagName) {
    super()
    this.tagName = tagName.toUpperCase()
    this.nodeName = this.tagName
    this.classList = new ClassList()
    this.style = new Style()
    /** @type {Record<string, string>} */
    this.dataset = {}
    /** @type {Map<string, string>} */
    this._attributes = new Map()
    this.innerHTML = ''
    this.id = ''
  }

  get className() { return this.classList.value }
  set className(value) {
    this.classList = new ClassList()
    this.classList.add(...String(value).split(/\s+/).filter(Boolean))
  }

  get children() { return this.childNodes }

  /**
   * @param {string} name
   * @param {string} value
   */
  setAttribute(name, value) { this._attributes.set(name, String(value)) }
  /** @param {string} name */
  getAttribute(name) { return this._attributes.get(name) ?? null }
  /** @param {string} name */
  hasAttribute(name) { return this._attributes.has(name) }
  /** @param {string} name */
  removeAttribute(name) { this._attributes.delete(name) }

  querySelector() { return null }
  querySelectorAll() { return [] }
  getElementsByTagName() { return [] }
  getElementsByClassName() { return [] }
  closest() { return null }
  matches() { return false }
  focus() {}
  blur() {}
  click() {}
  scrollIntoView() {}
  animate() { return { finished: Promise.resolve(), cancel() {}, finish() {}, play() {}, pause() {} } }
  getAnimations() { return [] }
  getBoundingClientRect() { return { x: 0, y: 0, width: 0, height: 0, top: 0, right: 0, bottom: 0, left: 0 } }
  getClientRects() { return [] }
  attachShadow() { return new Element('shadow-root') }
  get clientWidth() { return 0 }
  get clientHeight() { return 0 }
  get offsetWidth() { return 0 }
  get offsetHeight() { return 0 }
  get scrollWidth() { return 0 }
  get scrollHeight() { return 0 }
}

export class Document extends Node {
  constructor() {
    super()
    this.documentElement = new Element('html')
    this.head = new Element('head')
    this.body = new Element('body')
    this.documentElement.append(this.head, this.body)
    this.visibilityState = 'visible'
    this.hidden = false
    this.readyState = 'complete'
    this.cookie = ''
    this.title = 'OpenTubeX'
    this.dir = 'ltr'
    /** @type {Element | null} */
    this.activeElement = this.body
    this.fullscreenElement = null
    this.fonts = { ready: Promise.resolve(), check: () => true, load: async () => [], add() {}, delete() {} }
    this.adoptedStyleSheets = []
  }

  /** @param {string} tagName */
  createElement(tagName) { return new Element(tagName) }
  /** @param {string} _namespace @param {string} tagName */
  createElementNS(_namespace, tagName) { return new Element(tagName) }
  createDocumentFragment() { return new Element('#document-fragment') }
  /** @param {string} text */
  createTextNode(text) {
    const node = new Node()
    node.textContent = text
    return node
  }

  getElementById() { return null }
  querySelector() { return null }
  querySelectorAll() { return [] }
  getElementsByTagName() { return [] }
  getElementsByClassName() { return [] }
  hasFocus() { return false }
  exitFullscreen() { return Promise.resolve() }
  getAnimations() { return [] }
  /** @param {any[]} _arguments */
  startViewTransition(..._arguments) {
    return { finished: Promise.resolve(), ready: Promise.resolve(), updateCallbackDone: Promise.resolve(), skipTransition() {} }
  }
}

/** @param {string} query */
export function matchMedia(query) {
  const list = new EventTarget()
  return Object.assign(list, {
    media: query,
    // The TV is a large screen without a pointer, in dark mode.
    matches: /prefers-color-scheme:\s*dark|min-width/.test(query),
    onchange: null,
    addListener() {},
    removeListener() {},
  })
}

/** Observers of a DOM that never changes. */
export class InertObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() { return [] }
}
