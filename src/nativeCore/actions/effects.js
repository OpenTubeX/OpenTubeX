// @ts-check
import { routeText } from '../format/routes.js'

/**
 * What the interface does after an action that the core cannot finish: open a
 * page or link, or show a sheet or question. See `Effect` of the model package.
 * @typedef {{ type: 'open', route: string | undefined, newTab?: boolean, background?: boolean, incognito?: boolean, audioOnly?: boolean, title?: string, avatar?: string | null, thumbnail?: string | null }
 *   | { type: 'link', url: string }
 *   | { type: 'sheet', sheet: string, input: any }
 *   | { type: 'settings', section: string, tab?: string }
 *   | { type: 'tab', id: string }
 *   | { type: 'confirm', title: string, message?: string, confirm: string, icon?: string, destructive?: boolean, method: string, input: any }} Effect
 */

/**
 * @param {any} route
 * @param {{ newTab?: boolean, background?: boolean, incognito?: boolean, audioOnly?: boolean, title?: string, avatar?: string | null, thumbnail?: string | null }} [options]
 * @returns {Effect}
 */
export function openPage(route, options = {}) {
  return { type: 'open', route: routeText(route), ...options }
}

/** @param {string} url @returns {Effect} */
export function openLink(url) {
  return { type: 'link', url }
}

/** @param {string} sheet @param {any} [input] @returns {Effect} */
export function openSheet(sheet, input = {}) {
  return { type: 'sheet', sheet, input }
}

/** Shows a section of the settings, such as the downloads. @param {string} section @param {string} [tab] @returns {Effect} */
export function openSettings(section, tab) {
  return { type: 'settings', section, ...(tab ? { tab } : {}) }
}

/** @param {Omit<Extract<Effect, { type: 'confirm' }>, 'type'>} question @returns {Effect} */
export function ask(question) {
  return { type: 'confirm', ...question }
}
