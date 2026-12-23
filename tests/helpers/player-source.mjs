import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import vm from 'node:vm'

const directory = new URL('../../src/renderer/components/FtShakaVideoPlayer/', import.meta.url)
const component = readFileSync(new URL('FtShakaVideoPlayer.vue', directory), 'utf8')

/**
 * The statements inside of a composable, without its indentation and what it
 * returns, so that tests can cut out a function by its name wherever it lives.
 * @param {string} source
 */
function unwrapComposable(source) {
  return source
    .replace(/^export function use\w+\([^]*?\) \{\n([^]*?)\n\}$/gm, (_match, body) => (
      body.replace(/^ {2}/gm, '').replace(/^return (?:\{ .* \}|\{\n[^]*?\n\})$/m, '')
    ))
    .replace(/^export (?=(?:async )?function |const |class )/gm, '')
}

/** The player's component and all of its composables. */
export const playerSource = [
  component,
  ...readdirSync(new URL('opentubex/', directory))
    .filter(name => name.endsWith('.js'))
    .map(name => unwrapComposable(readFileSync(new URL(`opentubex/${name}`, directory), 'utf8'))),
].join('\n')

/**
 * One statement of the player, such as a function, a watcher, or a variable.
 * @param {string} start its first words, such as `function seekBySeconds(`
 */
export function playerStatement(start) {
  const index = playerSource.startsWith(start) ? 0 : playerSource.indexOf(`\n${start}`) + 1
  assert.notEqual(index, 0, `The player has no statement that starts with: ${start}`)
  const lines = playerSource.slice(index).split('\n')
  for (let count = 1; count <= lines.length; count++) {
    const statement = lines.slice(0, count).join('\n')
    try {
      // The first lines that parse are the whole statement.
      new vm.Script(statement) // eslint-disable-line no-new
      return statement
    } catch {}
  }
}

/**
 * The statements of a whole composable, such as `useShortsNavigation`.
 * @param {string} name
 */
export function playerModule(name) {
  const source = readFileSync(new URL(`opentubex/${name}.js`, directory), 'utf8')
  const [, body] = new RegExp(`^export function ${name}\\([^]*?\\) \\{\\n([^]*?)\\n\\}$`, 'm').exec(source)
  return unwrapComposable(`export function ${name}() {\n${body}\n}`)
}

/** What the component's composables return, such as `seeking` and `sponsorBlock`. */
const namespaces = [...component.matchAll(/^const (\w+) = (?:use|create)[A-Z]\w*\(/gm)].map(match => match[1])

/** @param {string} name */
const capitalize = name => name[0].toUpperCase() + name.slice(1)

/**
 * Lets code of the player's composables run against a flat scope of stand-ins:
 * `seeking.canSeek()`, `playbackState.endSeekTarget`, `getPlayer()`, and
 * `errors.setIgnoreErrors(true)` all use the scope's own `canSeek`,
 * `endSeekTarget`, `player`, and `ignoreErrors`. Settings that the scope holds
 * as refs, such as `enableTimestampNotes`, are also what the store returns.
 * @template {Record<string, any>} T
 * @param {T} scope
 * @returns {T}
 */
export function connectPlayerScope(scope) {
  const shared = new Proxy(scope, {
    get(target, key) {
      if (typeof key !== 'string' || key in target) return Reflect.get(target, key)
      const [, access, name] = /^(get|set)([A-Z]\w*)$/.exec(key) ?? []
      if (!name) return undefined
      const variable = name[0].toLowerCase() + name.slice(1)
      return access === 'get' ? () => target[variable] : value => { target[variable] = value }
    },
  })
  for (const name of Object.keys(scope)) {
    for (const access of ['get', 'set']) {
      if (!(access + capitalize(name) in scope)) scope[access + capitalize(name)] = shared[access + capitalize(name)]
    }
  }
  for (const name of [...namespaces, 'player', 'ui']) {
    if (name === 'player' || name === 'ui') scope[`get${capitalize(name)}`] ??= () => scope[name]
    else if (!(name in scope)) scope[name] = shared
  }
  scope.store = {
    ...scope.store,
    getters: new Proxy(scope.store?.getters ?? {}, {
      get: (getters, key) => key in getters || typeof key !== 'string'
        ? Reflect.get(getters, key)
        : scope[key[3]?.toLowerCase() + key.slice(4)]?.value,
    }),
  }
  return scope
}
