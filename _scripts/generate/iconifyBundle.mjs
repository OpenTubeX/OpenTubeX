/**
 * Regenerates the per-pack bundles from `iconMap.json`
 * and the installed `@iconify-json/*` packages.
 *
 * Usage: node _scripts/generate/iconifyBundle.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { getIconData } from '@iconify/utils'

const require = createRequire(import.meta.url)
const iconsDirectory = join(import.meta.dirname, '../../src/renderer/icons')
const iconMap = require(join(iconsDirectory, 'iconMap.json'))
const customPackIcons = require(join(iconsDirectory, 'customPackIcons.json'))

/**
 * @param {Record<string, object>} bundle
 * @param {string} prefix
 * @param {string} name
 */
function add(bundle, prefix, name) {
  const id = `${prefix}:${name}`
  const custom = customPackIcons[id]
  const data = custom
    ? { body: custom.body, width: 24, height: 24 }
    : getIconData(require(`@iconify-json/${prefix}/icons.json`), name)
  if (!data) throw new Error(`missing ${id}`)
  bundle[id] = data
}

const outputDirectory = join(iconsDirectory, 'iconifyBundles')
mkdirSync(outputDirectory, { recursive: true })

for (const [pack, prefix, field, bookmark] of [
  ['material', 'material-symbols', 'material', 'bookmark'],
  ['remix', 'ri', 'ri', 'bookmark-fill']
]) {
  const bundle = {}
  for (const mapping of Object.values(iconMap)) {
    add(bundle, prefix, mapping[field])
    if (mapping.simple) add(bundle, 'simple-icons', mapping.simple)
  }
  add(bundle, prefix, bookmark)

  const outPath = join(outputDirectory, `${pack}.json`)
  writeFileSync(outPath, `${JSON.stringify(bundle)}\n`)
  console.log(`Wrote ${Object.keys(bundle).length} ${pack} icons → ${outPath}`)
}
