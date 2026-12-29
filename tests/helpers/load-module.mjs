import { existsSync, readFileSync } from 'node:fs'
import { createRequire, isBuiltin, registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { compileFunction } from 'node:vm'

const require = createRequire(import.meta.url)
const root = new URL('../../', import.meta.url)
// Build aliases, files that aren't code, the parts that start the whole app,
// and helpers that read the page when they load. What they export is undefined
// in a test, so a load that needs one of them provides what it uses.
const PLACEHOLDER = /^(?:electron(?:\/renderer)?|youtubei\.js|DB_HANDLERS_ELECTRON_RENDERER_OR_WEB|@opentubex\/icons)$|\.(?:css|scss|svg|png|vue)$|\/src\/renderer\/(?:router\/index|helpers\/(?:anchoredPosition|animationSpeed|backdropClick|reducedMotion))\.js$/

/**
 * @typedef {object} Load
 * @property {Record<string, any>} stand
 * @property {Record<string, object>} modules
 * @property {boolean} shallow
 * @property {boolean} composables
 * @property {boolean} templates
 * @property {Set<string>} roots
 * @property {Set<string>} used names in `stand` that the code uses
 * @property {(() => void)[]} refresh makes the modules use a new `stand`
 * @property {boolean} reusable whether `refresh` covers everything that `stand` replaces
 */

/** @type {Map<string, Load>} */
const loads = new Map()
/** @type {Map<string, { load: Load, result: Record<string, any>[] }>} */
const reused = new Map()
/** @type {Record<string, unknown>[]} */
const standIns = []
/** The index in `standIns` of a module's exports, so that loads with the same ones share a module. @type {Map<object, number>} */
const standInIds = new Map()
const NOTHING = {}
let shaka
/** The Shaka Player build that the app uses, which reads the page when it loads. */
function loadShaka() {
  if (!shaka) {
    shaka = {}
    const page = new Proxy(globalThis, { get: (target, name) => name === 'addEventListener' ? () => {} : Reflect.get(target, name) })
    const source = readFileSync(require.resolve('shaka-player/dist/shaka-player.ui-es2021.js'), 'utf8')
    compileFunction(source, ['self', 'window', 'document', 'exports'])(page, page, { createElement: () => ({}) }, shaka)
  }
  return shaka
}
const shakaModule = { default: new Proxy({}, { get: (_, name) => loadShaka()[name] }) }

/** Names of functions whose results are used as objects right away. */
const FACTORY = /^(?:use|create|setup)[A-Z]|^get\w*Service$/

/** What isn't there because a load doesn't need it: a function, a class, an empty list, and an empty ref whose properties are the same. */
export const inert = new Proxy(function () {}, {
  set: () => true,
  get(_, name) {
    if (name === Symbol.toPrimitive) return () => ''
    if (name === Symbol.iterator) return () => [].values()
    if (typeof name === 'symbol' || /^(?:value|then|__v_.*)$/.test(name)) return undefined
    if (/^(?:concat|filter|flatMap|map|slice|toSorted)$/.test(name)) return () => []
    return FACTORY.test(name) ? () => inert : inert
  },
})
globalThis.__testLoader = {
  loads,
  standIns,
  inert,
  withBindings(value, bindings) {
    // A composable can also return an array, a function, or an instance of a class.
    if (value !== undefined && Object.getPrototypeOf(value) !== Object.prototype) return value
    const returned = Object.getOwnPropertyDescriptors(value ?? {})
    const getters = Object.fromEntries(Object.entries(returned).filter(([, { get }]) => get))
    return Object.defineProperties({}, { ...returned, ...Object.getOwnPropertyDescriptors(bindings), ...getters })
  },
}
let nextLoad = 0

/**
 * The module's code. What a component's `setup()` returns is all the bindings
 * of its `<script setup>`, or the function that renders its template.
 */
function readSource(file, templates) {
  const source = readFileSync(file, 'utf8')
  if (file.endsWith('.json')) return `export default ${source}`
  if (!file.endsWith('.vue')) return source
  const { compileScript, parse } = require('vue/compiler-sfc')
  return compileScript(parse(source, { filename: file }).descriptor, { id: 'test', inlineTemplate: templates }).content
}

const IMPORT = /^import\s+(?:([\w$]+)\s*,?\s*)?(?:\*\s+as\s+([\w$]+)\s+|\{([^}]*)\}\s*)?from\s+(['"])([^'"]+)\4[^\n]*$/gm
const EXPORT_FROM = /^export\s+\{([^}]*)\}\s+from\s+(['"])([^'"]+)\2/gm
const DECLARATION = /^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function\*?|class|const|let|var)\s+([\w$]+)/gm

/** @param {string} names what stands between the braces of an import or export */
function parseNames(names) {
  return (names ?? '').replace(/\/\*[^]*?\*\/|\/\/.*/g, '').split(',').map(name => name.trim()).filter(Boolean)
    .map(name => name.split(/\s+as\s+/)).map(([imported, local = imported]) => ({ imported, local }))
}

const DESTRUCTURING = /^( *)((?:export )?(?:const|let) \{)([^{}]*)(?=\} =\s)/gm

/** @param {string} names what stands between the braces of a destructuring */
function parseDestructured(names) {
  return parseNames(names.replaceAll(/\s*:\s*/g, ' as ')).map(({ local }) => local.split(/\s*=/)[0])
}

/** The names that code declares without indentation. */
function declaredNames(source) {
  return [
    ...Array.from(source.matchAll(DECLARATION), match => match[1]),
    ...Array.from(source.matchAll(DESTRUCTURING)).filter(match => match[1] === '').flatMap(match => parseDestructured(match[3])),
  ]
}

/** @typedef {{ statement: string, specifier: string, names: { imported: string, local?: string }[] }} Import */
/** @type {Map<string, { source: string, imports: Import[], exports: Import[], declared: Set<string>, identifiers: Set<string> }>} */
const analyses = new Map()
/** What a file imports, declares, and uses, whatever a load replaces of it. */
function analyze(file, templates) {
  const key = `${templates ? 'template of ' : ''}${file}`
  if (!analyses.has(key)) {
    const source = readSource(file, templates)
    const withoutComments = source.replace(/\/\*[^]*?\*\/|(?:^|\s)\/\/ .*/gm, '')
    analyses.set(key, {
      source,
      imports: Array.from(source.matchAll(IMPORT), ([statement, defaultName, namespace, names, , specifier]) => ({
        statement,
        specifier,
        names: [
          ...defaultName ? [{ imported: 'default', local: defaultName }] : [],
          ...namespace ? [{ imported: '*', local: namespace }] : [],
          ...parseNames(names),
        ],
      })),
      exports: Array.from(source.matchAll(EXPORT_FROM), ([statement, names, , specifier]) => ({ statement, specifier, names: parseNames(names) })),
      declared: new Set(declaredNames(source)),
      identifiers: new Set(withoutComments.match(/(?<![\w$])(?<!(?<!\.\.)\.)[A-Za-z_$][\w$]*/g)),
    })
  }
  return analyses.get(key)
}

/** @param {Iterable<string>} names */
function accessors(names) {
  return `{ ${Array.from(new Set(names), name => (
    `get ${name}() { return ${name} }, set ${name}(value) { ${name} = value }`
  )).join(', ')} }`
}

const COMPOSABLE = /^(?:export (?:default )?function (?:use|create)\w*|function runApp)\([^]*?^\}$/gm

/** The load that code belongs to. Its key replaces `LOAD_KEY`, so that other loads can use the code. */
const LOAD = "globalThis.__testLoader.loads.get('LOAD_KEY')"

/**
 * Replaces what the code declares at this indentation: variables where they
 * are declared, and functions from the start of the scope, as they are hoisted.
 * @param {string} indentation
 * @param {string[]} names what the load provides
 * @param {Set<string>} used gets the names that the code declares
 */
function replaceDeclarations(code, indentation, names, used) {
  let functions = ''
  for (const name of names) {
    const value = `${LOAD}.stand.${name}`
    const local = name.replaceAll('$', '\\$')
    if (code.includes(` ${name}(`) && new RegExp(`^${indentation}(?:export )?(?:async )?function\\*? ${local}\\(`, 'm').test(code)) functions += `${name} = ${value}; `
    else if (!code.includes(` ${name} = `)) continue
    else {
      const replaced = code.replace(new RegExp(`^(${indentation}(?:export )?(?:const|let|var) )${local} = `, 'gm'), (_, start) => `${start}${name} = ${value}, __original_${name} = `)
      if (replaced === code) continue
      code = replaced
    }
    used.add(name)
  }
  code = code.replace(DESTRUCTURING, (statement, indent, start, declared) => {
    if (indent !== indentation) return statement
    const replaced = parseDestructured(declared).filter(name => names.includes(name))
    replaced.forEach(name => used.add(name))
    return indent + replaced.map(name => `${start.startsWith('export') ? 'export ' : ''}const ${name} = ${LOAD}.stand.${name}; `).join('') + start +
      replaced.reduce((rest, name) => rest.replace(new RegExp(`(:\\s*)?(?<![\\w$])${name}(?!\\w|\\s*:)`), (_, renamed) => `${renamed ?? `${name}: `}__original_${name}`), declared)
  })
  return { code, functions }
}

/** Makes composables return all of their bindings, as components do. */
function exposeComposables(source, provided, used) {
  return source.replace(COMPOSABLE, original => {
    const { code, functions } = replaceDeclarations(original, '  ', provided, used)
    const composable = code.replace(') {\n', () => `) { ${functions}\n`)
    const names = Array.from(composable.matchAll(/^ {2}(?:async )?(?:function\*?|class|const|let) ([\w$]+)/gm), match => match[1])
    for (const [, destructured] of composable.matchAll(/^ {2}const \{([^}]*)\} = /gm)) {
      names.push(...parseNames(destructured).map(({ local }) => local.split(/\s*[:=]\s*/).at(-1)))
    }
    const bindings = accessors(names)
    const end = composable.lastIndexOf('\n  return ')
    const [value] = /^[^]*(?=\n\}$)/.exec(composable.slice(end + '\n  return '.length)) ?? []
    return end === -1 || value === undefined
      ? `${composable.slice(0, -1)}  return globalThis.__testLoader.withBindings({}, ${bindings})\n}`
      : `${composable.slice(0, end)}\n  return globalThis.__testLoader.withBindings(${value}, ${bindings})\n}`
  })
}

/** @type {Map<string, { imports: Map<string, string[]>, source: string, used: Set<string>, reusable: boolean }>} */
const rewrites = new Map()

/**
 * Replaces what a load provides, without moving any line.
 * @param {string[]} stand the names that the load provides
 * @param {{ templates: boolean, isRoot: boolean, isComponent: boolean }} options
 */
function rewrite(file, stand, { templates, isRoot, isComponent }) {
  const key = JSON.stringify([file, templates, isRoot, stand])
  if (!rewrites.has(key)) rewrites.set(key, rewriteOnce(file, stand, { templates, isRoot, isComponent }))
  return rewrites.get(key)
}

/** @type {typeof rewrite} */
function rewriteOnce(file, stand, { templates, isRoot, isComponent }) {
  const analysis = analyze(file, templates)
  let { source, imports } = analysis
  const provided = stand.filter(name => analysis.identifiers.has(name) && !analysis.declared.has(name))
  const used = new Set(provided)
  let reusable = true
  let functions = ''
  if (isRoot) {
    // What runs only once doesn't change when another test uses the load again.
    const runsOnce = isComponent ? source.slice(0, source.search(/^ {2}setup\(/m)) : source
    if (declaredNames(runsOnce).some(name => stand.includes(name))) reusable = false
    ;({ code: source, functions } = replaceDeclarations(source, '', stand, used))
  }
  imports = imports.map(({ statement, specifier, names }) => {
    const kept = names.filter(({ local }) => !provided.includes(local))
    if (kept.length < names.length) {
      const named = kept.filter(({ imported }) => imported !== '*')
      const rest = [
        ...kept.filter(({ imported }) => imported === '*').map(({ local }) => `import * as ${local} from '${specifier}';`),
        ...named.length > 0 ? [`import { ${named.map(({ imported, local }) => `${imported} as ${local}`).join(', ')} } from '${specifier}'`] : [],
      ]
      source = source.replace(statement, () => rest.join(' ') + '\n'.repeat(statement.split('\n').length - 1))
    }
    return { specifier, names: kept }
  })
  let scope = ''
  if (provided.length > 0) {
    const names = `{ ${provided.join(', ')} } = ${LOAD}.stand`
    scope = `let ${names}; ${LOAD}.refresh.push(() => { (${names}) }); `
  }
  let bindings = ''
  if (isRoot) {
    // The code in a component's `setup()` isn't indented, but it isn't top-level either.
    bindings = `\nexport const __bindings = ${accessors([...provided, ...isComponent ? [] : analysis.declared])}`
    source = exposeComposables(source, stand, used)
    if (isComponent) source = source.replace(/^ {2}setup\(.*\) \{$/m, start => `${start} ${functions}`)
    else scope += functions
  }
  /** @type {Map<string, string[]>} */
  const importedNames = new Map()
  for (const { specifier, names } of [...imports, ...analysis.exports]) {
    importedNames.set(specifier, [...importedNames.get(specifier) ?? [], ...names.map(({ imported }) => imported).filter(name => name !== '*')])
  }
  return { imports: importedNames, source: scope + source + bindings, used, reusable }
}

/**
 * A module whose exports, including the ones that `importer` asks for, come
 * from `exports`. The others are undefined, or inert in a shallow load.
 */
function standInUrl(load, specifier, exports, importer) {
  const names = new Set([...Object.keys(exports), ...importers.get(importer).get(specifier) ?? []])
  const last = standIns[standInIds.get(exports)]
  if (!last || Object.keys({ ...exports, ...last }).some(name => exports[name] !== last[name])) standInIds.set(exports, standIns.push({ ...exports }) - 1)
  const source = [...names].map(name => {
    const isFactory = FACTORY.test(name)
    const value = Object.hasOwn(exports, name) || !(load.shallow || isFactory)
      ? `stand.${name}`
      : `${isFactory ? '() => ' : ''}globalThis.__testLoader.inert`
    return name === 'default' ? `export default ${value}` : `export const ${name} = ${value}`
  }).join('\n')
  return `data:text/javascript,${encodeURIComponent(`const stand = globalThis.__testLoader.standIns[${standInIds.get(exports)}]\n${source}`)}`
}
/** @type {Map<string, string | undefined>} */
const resolved = new Map()
/** The file that an import stands for, which can lack its extension. */
function resolveFile(href) {
  if (!resolved.has(href)) {
    const suffix = ['', '.js', '.vue', '/index.js'].find(suffix => (suffix !== '' || /\.\w+$/.test(href)) && existsSync(fileURLToPath(href + suffix)))
    resolved.set(href, suffix === undefined ? undefined : href + suffix)
  }
  return resolved.get(href)
}
/** The names that each loaded file imports, by its URL and what it imports them from. */
const importers = new Map()

registerHooks({
  resolve(specifier, context, nextResolve) {
    const key = context.parentURL?.startsWith('file:') && new URL(context.parentURL).searchParams.get('load')
    const load = key ? loads.get(key) : undefined
    if (!load) return nextResolve(specifier, context)
    const standIn = exports => ({ shortCircuit: true, url: standInUrl(load, specifier, exports, context.parentURL) })
    if (Object.hasOwn(load.modules, specifier)) return standIn(load.modules[specifier])
    if (!load.composables && importers.get(context.parentURL).get(specifier)?.every(name => /^use[A-Z]/.test(name)) && specifier !== 'vue') return standIn(NOTHING)
    if (specifier === 'shaka-player') return standIn(shakaModule)
    if (PLACEHOLDER.test(specifier) && !specifier.startsWith('.')) return standIn(NOTHING)
    if (!specifier.startsWith('.') && !specifier.startsWith('@root/')) {
      return load.shallow && specifier !== 'vue' && !isBuiltin(specifier) ? standIn(NOTHING) : nextResolve(specifier, context)
    }

    const base = new URL(specifier.replace(/^@root\//, root.href), context.parentURL)
    base.search = ''
    const file = resolveFile(base.href)
    if (!file) throw new Error(`Cannot resolve ${specifier} from ${context.parentURL}`)
    const path = file.slice(root.href.length)
    if (Object.hasOwn(load.modules, path)) return standIn(load.modules[path])
    if (path === 'src/renderer/i18n/index.js') return standIn({ default: inert })
    if (path === 'src/renderer/store/index.js') return standIn({ default: { state: {}, getters: {}, subscribe() {}, watch() {} } })
    if (!load.roots.has(path) && (load.shallow || PLACEHOLDER.test(`/${path}`))) return standIn(NOTHING)
    return { shortCircuit: true, format: 'module', url: `${file}?load=${key}` }
  },
  load(url, context, nextLoad) {
    const key = url.startsWith('file:') && new URL(url).searchParams.get('load')
    if (!key) return nextLoad(url, context)
    const path = url.slice(root.href.length).split('?')[0]
    const load = loads.get(key)
    const { imports, source, used, reusable } = rewrite(fileURLToPath(url.split('?')[0]), Object.keys(load.stand), {
      templates: load.templates,
      isRoot: load.roots.has(path),
      isComponent: path.endsWith('.vue'),
    })
    used.forEach(name => load.used.add(name))
    load.reusable &&= reusable
    importers.set(url, imports)
    return { shortCircuit: true, format: 'module', source: source.replaceAll('LOAD_KEY', key) }
  },
})

/**
 * Imports source files with their real dependencies, in new copies that share
 * nothing with other loads. `stand` replaces, by the name they have in the
 * code, imports and globals of these files and of what they import, and what
 * the files declare at the top level, in their composables, or in a component's
 * `<script setup>`. A name that none of the code uses throws, so that no
 * stand-in outlives its code.
 *
 * The result has every top-level binding of a file, exported or not, and the
 * file's composables return all of theirs. Assigning to one, or to a stand-in,
 * changes it in the file.
 * @param {string[]} paths relative to the repository root
 * @param {Record<string, any>} [stand]
 * @param {object} [options]
 * @param {Record<string, object>} [options.modules] exports of replaced modules
 *   by path or package name, for modules that are imported dynamically
 * @param {boolean} [options.shallow] doesn't load what the files import, except
 *   from Vue and Node. What `stand` doesn't provide of it does nothing when it
 *   is called and reads as an empty ref, and so do its properties and what
 *   composables return.
 * @param {boolean} [options.composables] whether to load modules that export
 *   only composables. If not, the same applies to these.
 * @param {boolean} [options.templates] whether components render their templates
 *   instead of exposing their bindings
 * @param {string[]} [options.optional] names in `stand` that the files may not use
 * @param {boolean} [options.reuse] uses the modules of the last load again that
 *   replaced the same names, in the same `process.env`, so they keep what they
 *   store at their top level
 * @returns {Promise<Record<string, any>[]>}
 */
export async function loadModules(paths, stand = {}, { modules = {}, shallow = false, composables = true, templates = false, optional = [], reuse = false } = {}) {
  // Code that uses the page gets an empty one, and the main process's code its folder in a build.
  const frames = { requestAnimationFrame: callback => setImmediate(callback, performance.now()), cancelAnimationFrame: clearImmediate }
  const page = { window: Object.assign(new EventTarget(), { setTimeout, clearTimeout, ...frames }), localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, __dirname: fileURLToPath(new URL('dist', root)), ...frames }
  for (const [name, value] of Object.entries(page)) {
    if (name in globalThis || Object.hasOwn(stand, name)) continue
    stand = { ...stand, [name]: value }
    optional = [...optional, name]
  }
  const reuseKey = JSON.stringify([paths, Object.keys(stand).sort(), stand.process?.env, Object.keys(modules), shallow, composables, templates])
  const last = reuse && reused.get(reuseKey)
  if (last && Object.entries(modules).every(([path, exports]) => last.load.modules[path] === exports)) {
    const { load, result } = last
    load.stand = stand
    load.refresh.forEach(refresh => refresh())
    return result
  }
  const key = String(nextLoad++)
  /** @type {Load} */
  const load = { stand, modules, shallow, composables, templates, roots: new Set(paths), used: new Set(), refresh: [], reusable: true }
  loads.set(key, load)
  const namespaces = await Promise.all(paths.map(path => import(`${root.href}${path}?load=${key}`)))
  const unused = Object.keys(stand).filter(name => !load.used.has(name) && !optional.includes(name))
  if (unused.length > 0) throw new Error(`Nothing uses ${unused.join(', ')} in ${paths.join(', ')}`)
  const result = namespaces.map((namespace, index) => new Proxy(namespace.__bindings, {
    get(bindings, name) {
      if (name in bindings) return bindings[name]
      if (name in namespace) return namespace[name]
      if (typeof name === 'symbol' || name === 'then') return undefined
      throw new Error(`${paths[index]} has no top-level ${name}`)
    },
  }))
  if (reuse && load.reusable) reused.set(reuseKey, { load, result })
  return result
}

/**
 * Imports one source file as `loadModules` does.
 * @param {string} path relative to the repository root
 * @param {Record<string, any>} [stand]
 * @param {Parameters<typeof loadModules>[2]} [options]
 */
export async function loadModule(path, stand, options) {
  return (await loadModules([path], stand, options))[0]
}
