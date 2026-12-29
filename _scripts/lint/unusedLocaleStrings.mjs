// Fails on strings in en-US.yaml that nothing in the code names, so that a
// removed feature takes its strings along before every language translates them.
// A string counts as named when its full path, its own key, the start of its
// path in front of a dynamic part, or a group read with tm() is in the code or
// in the settings that the native Android app describes in JSON.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { load } from 'js-yaml'

const source = execFileSync('git', [
  'ls-files', '--cached', '--others', '--exclude-standard',
  'src', '_scripts', 'android/app/src', 'ios', 'tvos'
], { encoding: 'utf8' })
  .split('\n')
  .filter(file => (/\.(?:js|mjs|vue|java|kt|swift)$/.test(file) || file.startsWith('_scripts/android/settings/')) && existsSync(file))
  .map(file => readFileSync(file, 'utf8'))
  .join('\n')
  .replaceAll("\\'", "'")
  .replaceAll('&quot;', '"')
// Shared starts of paths, like `const general = 'Settings.General Settings.'` for `${general}Locale Preference`
const prefixes = new Map(Array.from(source.matchAll(/^const (\w+) = '([A-Z][^'\n]*\.)'$/gm), ([, name, prefix]) => [name, prefix]))
// Kotlin keeps the start of a path in a constant, as in "$SYNC.Sign In".
const constants = Array.from(source.matchAll(/\bval (\w+) = "([A-Z][^"$\n]*)"/g))
const code = [source.replaceAll(/\$\{(\w+)\}/g, (placeholder, name) => prefixes.get(name) ?? placeholder), ...Array.from(source.matchAll(/"\$(\w+)(\.[^"\n]*")/g), ([, name, rest]) => (
  constants.filter(constant => constant[1] === name).map(constant => `"${constant[2]}${rest}`)
)).flat()].join('\n')

const QUOTES = /['"`]/
const texts = new Set(code.split(/['"`\n]/))
const properties = new Set(Array.from(code.matchAll(/(\w+):/g), match => match[1]))
const groups = [
  ...Array.from(code.matchAll(/\btm\(\s*['"`]([^'"`]+)/g), match => `${match[1]}.`),
  ...Array.from(code.matchAll(/['"`]([A-Z][^'"`$\n]*\.)(?:\$\{|['"]\s*\+)/g), match => match[1])
]
const isNamed = text => text.split(QUOTES).every(part => texts.has(part))

/**
 * @param {Record<string, any>} messages
 * @param {string} [prefix]
 * @returns {string[]}
 */
function findUnused(messages, prefix = '') {
  return Object.entries(messages).flatMap(([key, value]) => {
    const path = prefix + key
    if (typeof value === 'object') return findUnused(value, `${path}.`)
    return isNamed(path) || isNamed(key) || properties.has(key) || groups.some(group => path.startsWith(group)) ? [] : [path]
  })
}

const unused = findUnused(load(readFileSync('static/locales/en-US.yaml', 'utf8')))
if (unused.length > 0) {
  console.error(`Nothing uses these strings. Remove them from the files in static/locales and static/locales/ai:\n${unused.join('\n')}`)
  process.exitCode = 1
}
