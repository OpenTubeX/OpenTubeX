// @ts-check
// An inert document. Shared modules that the core loads touch the DOM while
// they load, for styles, listeners and media queries; the tvOS app draws its
// interface natively, so nothing here renders and nodes keep no tree.

import { EventTarget } from './events.js'

class Style {
  /** @param {string} name */
  getPropertyValue(name) { return this[name] ?? '' }
  /** @param {string} name */
  removeProperty(name) { delete this[name] }
}

export class Node extends EventTarget {
  constructor() {
    super()
    this.textContent = ''
  }

  get parentNode() { return null }
  get isConnected() { return false }
  append() {}
  appendChild() {}
  removeChild() {}
  remove() {}
}

export class Element extends Node {
  /** @param {string} tagName */
  constructor(tagName) {
    super()
    this.tagName = tagName.toUpperCase()
    this.style = new Style()
    /** @type {Record<string, string>} */
    this.dataset = {}
  }

  getAttribute() { return null }
  hasAttribute() { return false }
  querySelector() { return null }
  querySelectorAll() { return [] }
  closest() { return null }
  matches() { return false }
}

export class Document extends Node {
  constructor() {
    super()
    this.documentElement = new Element('html')
    this.head = new Element('head')
    this.body = new Element('body')
    this.visibilityState = 'visible'
    this.hidden = false
    this.readyState = 'complete'
  }

  /** @param {string} tagName */
  createElement(tagName) { return new Element(tagName) }
  createTextNode() { return new Node() }
  getElementById() { return null }
  querySelector() { return null }
  querySelectorAll() { return [] }
  getAnimations() { return [] }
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
