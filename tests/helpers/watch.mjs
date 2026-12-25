import { readdirSync } from 'node:fs'

import { loadModules } from './load-module.mjs'

const directory = 'src/renderer/views/Watch'
const files = readdirSync(new URL(`../../${directory}/`, import.meta.url))
  .filter(name => name.endsWith('.js') && name !== 'Watch.js').map(name => `${directory}/${name}`)

/**
 * The Watch view's options, such as the `methods` and `computed` that a test
 * puts on a view that it builds. Only the view's own modules load. What
 * `stand` doesn't provide of their imports does nothing.
 * @param {Record<string, any>} [stand] replaces imports and globals as `loadModule` does
 */
export async function loadWatch(stand) {
  const [watch] = await loadModules([`${directory}/Watch.js`, ...files], stand, { shallow: true, reuse: true })
  return watch.default
}
