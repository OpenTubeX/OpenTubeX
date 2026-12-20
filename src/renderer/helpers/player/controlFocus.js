// @ts-check

import { isRendered } from '../rendered.js'

/**
 * Shaka and the custom controls give each element its identifying class
 * first; later classes are state such as `shaka-hidden`.
 * @param {Element} element
 */
function controlKey(element) {
  const name = element.classList[0]
  return name ? `${element.tagName}.${name}` : element.tagName
}

/**
 * Records where the focused element lies below `root`, so the same control can
 * be found again after Shaka rebuilds every control element.
 * @param {Element | null | undefined} root
 * @returns {{ key: string, index: number }[] | null}
 */
export function getFocusedControlPath(root) {
  let element = document.activeElement
  if (!root || !element || element === root || !root.contains(element)) return null
  const path = []
  while (element && element !== root) {
    const key = controlKey(element)
    let index = 0
    for (let sibling = element.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      if (controlKey(sibling) === key) index++
    }
    path.push({ key, index })
    element = element.parentElement
  }
  return path.reverse()
}

/**
 * @param {Element} parent
 * @param {{ key: string, index: number }[]} path
 */
function resolvePath(parent, path) {
  /** @type {Element | null} */
  let element = parent
  for (const { key, index } of path) {
    let count = 0
    element = Array.from(element.children).find(child => controlKey(child) === key && count++ === index) ?? null
    if (!element) return null
  }
  return element
}

/**
 * Finds the control at `path`, also when a menu it lies in has moved, such as
 * into the phone layout's sheet, by starting at the outermost element on the
 * path that `root` contains only once.
 * @param {Element} root
 * @param {{ key: string, index: number }[]} path
 */
function findControl(root, path) {
  const control = resolvePath(root, path)
  if (control) return control
  for (let level = 0; level < path.length - 1; level++) {
    const { key } = path[level]
    const dot = key.indexOf('.')
    if (dot === -1) continue
    const anchors = root.querySelectorAll(`${key.slice(0, dot)}.${CSS.escape(key.slice(dot + 1))}`)
    if (anchors.length !== 1) continue
    const found = resolvePath(anchors[0], path.slice(level + 1))
    if (found) return found
  }
  return null
}

/**
 * Focuses the control at `path`, or the `fallback` control in `root` when it
 * is gone or hidden, such as an item of a menu the rebuild closed. The focus
 * stays where it is when it has moved out of `root` in the meantime.
 * @param {Element | null | undefined} root
 * @param {{ key: string, index: number }[] | null} path
 * @param {string} [fallback]
 */
export function restoreControlFocus(root, path, fallback) {
  if (!root || !path) return
  const active = document.activeElement
  if (active && active !== document.body && !root.contains(active)) return
  for (const candidate of [findControl(root, path), fallback ? root.querySelector(fallback) : null]) {
    if (candidate && candidate === active) return
    if (candidate instanceof HTMLElement && isRendered(candidate)) {
      candidate.focus({ preventScroll: true })
      if (document.activeElement === candidate) return
    }
  }
}
