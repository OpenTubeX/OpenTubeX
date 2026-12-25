import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { shallowRef } from 'vue'

import { inert, loadModules } from './load-module.mjs'
import { mountComposable } from './mount-component.mjs'
import { createPlaybackState } from '../../src/renderer/components/FtShakaVideoPlayer/opentubex/playbackState.js'

const directory = 'src/renderer/components/FtShakaVideoPlayer'
const component = readFileSync(new URL(`../../${directory}/FtShakaVideoPlayer.vue`, import.meta.url), 'utf8')

/** What the component's composables return, such as `seeking` and `sponsorBlock`. */
const namespaces = [...component.matchAll(/^const (\w+) = (?:use(?!TemplateRef|Slots)|create)[A-Z]\w*\(/gm)].map(match => match[1])

/** @param {string} name */
const capitalize = name => name[0].toUpperCase() + name.slice(1)

/** @param {{ value: any }} object becomes a ref in place, so that a test can keep changing it */
function makeRef(object) {
  const state = shallowRef(object.value)
  Object.defineProperties(object, {
    __v_isRef: { value: true },
    value: { enumerable: true, get: () => state.value, set: value => { state.value = value } },
  })
}

/**
 * Lets the player's composables run against a flat scope of stand-ins:
 * `seeking.canSeek()`, `playbackState.endSeekTarget`, `getPlayer()`, and
 * `errors.setIgnoreErrors(true)` all use the scope's own `canSeek`,
 * `endSeekTarget`, `player`, and `ignoreErrors`. Settings that the scope holds
 * as refs, such as `enableTimestampNotes`, are also what the store returns.
 * What the scope doesn't have does nothing and reads as an empty ref, and a
 * plain `{ value }` becomes a ref.
 * @template {Record<string, any>} T
 * @param {T} scope
 * @returns {T} the scope as the options of a composable
 */
export function connectPlayerScope(scope) {
  const shared = new Proxy(scope, {
    get(target, key) {
      if (typeof key !== 'string' || key in target) return Reflect.get(target, key)
      const [, access, name] = /^(get|set)([A-Z]\w*)$/.exec(key) ?? []
      if (!name) return /^(?:then|__v_.*)$/.test(key) ? undefined : inert
      const variable = name[0].toLowerCase() + name.slice(1)
      return access === 'get' ? () => target[variable] : value => { target[variable] = value }
    },
  })
  for (const [name, value] of Object.entries(scope)) {
    if (value?.constructor === Object && Object.keys(value).join() === 'value') makeRef(value)
    for (const access of ['get', 'set']) {
      if (!(access + capitalize(name) in scope)) scope[access + capitalize(name)] = shared[access + capitalize(name)]
    }
  }
  for (const name of [...namespaces, 'player', 'ui']) {
    if (name === 'player' || name === 'ui') scope[`get${capitalize(name)}`] ??= () => scope[name]
    else if (!(name in scope)) scope[name] = shared
  }
  scope.props ??= {}
  scope.store = {
    commit() {},
    dispatch() {},
    ...scope.store,
    getters: new Proxy(scope.store?.getters ?? {}, {
      get: (getters, key) => key in getters || typeof key !== 'string'
        ? Reflect.get(getters, key)
        : scope[key[3]?.toLowerCase() + key.slice(4)]?.value,
    }),
  }
  return shared
}

/**
 * Runs some of the player's composables together. `scope` provides their
 * options and replaces, by name, imports, globals, and what they declare. It
 * gains all that they declare, so that they find each other's functions there
 * as in the player. One that another one uses only runs there. A name that
 * none of them uses throws.
 * @template {Record<string, any>} T
 * @param {string[]} names such as `useSeeking`
 * @param {T} scope
 * @param {Parameters<typeof loadModules>[2]} [load]
 * @returns {Promise<T & Record<string, any>>} `scope`, with an `unmount()`
 */
export async function runPlayerComposables(names, scope, load) {
  const provided = Object.keys(scope)
  const late = new Map()
  const paths = names.map(name => `${directory}/opentubex/${name}.js`)
  const source = paths.map(path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')).join('\n')
  for (const [name, value] of Object.entries({ ...createPlaybackState(), emit() {}, events: new EventTarget(), t: key => key })) scope[name] ??= value
  const options = connectPlayerScope(scope)
  // A function of a composable that runs later in the list
  for (const [, name] of source.matchAll(/^ {2}(?:async )?function (\w+)\(/gm)) {
    scope[name] ??= (...parameters) => {
      assert.notEqual(scope[name], late.get(name), `${name} was called before its composable ran`)
      return scope[name](...parameters)
    }
    late.set(name, scope[name])
  }
  const stand = Object.fromEntries([...provided, ...namespaces, 'store'].map(name => [name, scope[name]]))
  const modules = await loadModules(paths, stand, { ...load, optional: [...namespaces, 'store', ...provided.filter(name => new RegExp(`\\b(?:${name}|get${capitalize(name)})\\b`).test(source))], reuse: true })
  const { unmount } = mountComposable(() => {
    for (const [index, name] of names.entries()) {
      if (source.includes(`= ${name}(`)) continue
      for (const [key, binding] of Object.entries(Object.getOwnPropertyDescriptors(modules[index][name](options)))) {
        Object.defineProperty(scope, key, binding)
      }
    }
  })
  return Object.defineProperty(scope, 'unmount', { value: unmount, configurable: true })
}
