#!/usr/bin/env node
// Turns the settings of the native Android app, described in settings/*.json,
// into what the app and its core read:
//
// - android/app/src/nativeUi/res/raw/settings_tree.json: every category, tab,
//   section and row, without conditions
// - src/nativeCore/api/settingsRules.js: the conditions as functions, which the
//   core evaluates
// - src/nativeCore/api/settingsTargets.js: the labels that settings search finds
//   rows by
// - src/nativeCore/api/settingsNames.js: the methods and slices of the settings
//   pages, whose code loads when a page opens
//
// Run it after changing settings/*.json. `--check` fails when the generated
// files are outdated, or when the tree names a setting, message or getter that
// does not exist.
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { load } from 'js-yaml'
import { APP_ICON_PRESETS } from '../../src/appIconPresets.js'
import { getSettingPerformanceImpact } from '../../src/renderer/helpers/settingsPerformanceImpact.js'
import { SUBSCRIPTION_CHANNEL_SETTINGS_SYNC_KEY } from '../../src/renderer/helpers/subscription-settings-sync.js'
import { createDefaultSettings } from '../../src/settingsDefaults.js'

const root = path.join(import.meta.dirname, '../..')
const TREE_FILE = 'android/app/src/nativeUi/res/raw/settings_tree.json'
const RULES_FILE = 'src/nativeCore/api/settingsRules.js'
const NAMES_FILE = 'src/nativeCore/api/settingsNames.js'
const TARGETS_FILE = 'src/nativeCore/api/settingsTargets.js'
/** The order of the categories in the menu. */
const CATEGORIES = ['general', 'appearance', 'playback', 'add-ons', 'subscriptions', 'download', 'focus', 'privacy', 'data', 'sync', 'advanced']
const CONDITIONS = ['visibleWhen', 'enabledWhen', 'descriptionWhen', 'tooltipWhen', 'noticeWhen']

const read = file => readFileSync(path.join(root, file), 'utf8')
const messages = load(read('static/locales/en-US.yaml'))
const defaults = createDefaultSettings({ supportsLocalApi: true, isElectron: false, isTelevision: false })
/** @type {string[]} */
const problems = []

/** Setting names in the source of the store, which generates a getter for each setting and adds others. */
const getterSources = readdirSync(path.join(root, 'src/renderer/store/modules')).filter(file => file.endsWith('.js'))
  .map(file => read(`src/renderer/store/modules/${file}`)).join('\n')

/** Checks a message and returns its key as vue-i18n takes it, which has parts with dots in brackets. */
function checkMessage(key, where) {
  let value = messages
  let quoted = ''
  // Keys can contain dots themselves, so take the longest part that matches.
  let rest = key
  while (rest !== '') {
    let part = rest
    while (!Object.hasOwn(value ?? {}, part) && part.includes('.')) part = part.slice(0, part.lastIndexOf('.'))
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, part)) {
      problems.push(`${where}: no message ${key}`)
      return key
    }
    value = value[part]
    quoted += /[.[\]'"]/.test(part) ? `["${part}"]` : quoted === '' ? part : `.${part}`
    rest = rest.slice(part.length + 1)
  }
  if (typeof value !== 'string') problems.push(`${where}: ${key} is a group of messages`)
  return quoted
}

function checkGetters(condition, where) {
  for (const [, getter] of condition.matchAll(/getters\.(get\w+)/g)) {
    const setting = getter[3].toLowerCase() + getter.slice(4)
    if (!Object.hasOwn(defaults, setting) && !new RegExp(`\\b${getter}\\b`).test(getterSources)) problems.push(`${where}: no getter ${getter}`)
  }
}

/** The name the app looks an icon up by. Only brands and outlined icons need their pack. */
function iconName([pack, name]) {
  return pack === 'fab' || pack === 'far' ? `${pack}:${name}` : name
}

/** @type {{ id: string, kind: string, conditions: Record<string, string> }[]} */
const rules = []
/** @type {object[]} */
const targets = []

function compactOption(option, where) {
  if (option.value === undefined) problems.push(`${where}: option without a value`)
  if (option.labelKey) checkMessage(option.labelKey, where)
  if (option.groupLabelKey) checkMessage(option.groupLabelKey, where)
  return { ...option, ...(option.icon && { icon: iconName(option.icon) }) }
}

function compact(node, where) {
  const result = {}
  for (const [name, value] of Object.entries(node)) {
    if (CONDITIONS.includes(name) || name === 'searchKeys') continue
    if (name.endsWith('Key') && name !== 'jsonKey') checkMessage(value, where)
    if (name.endsWith('Keys') && Array.isArray(value)) value.forEach(key => checkMessage(key, where))
    result[name] = name === 'icon' ? iconName(value) : value
  }
  const conditions = Object.fromEntries(CONDITIONS.filter(name => node[name]).map(name => [name, node[name]]))
  Object.values(conditions).forEach(condition => checkGetters(condition, where))
  return { result, conditions }
}

function addRule(kind, id, conditions) {
  if (Object.keys(conditions).length > 0) rules.push({ kind, id, conditions })
}

const rowIds = new Set()

function compactRow(row, place) {
  const where = `${place.category}/${place.tab}/${row.id}`
  if (rowIds.has(row.id)) problems.push(`${where}: the row ID is used twice`)
  rowIds.add(row.id)
  const { result, conditions } = compact(row, where)
  addRule('row', row.id, conditions)
  const settings = row.settingIds ?? (row.settingId ? [row.settingId] : [])
  for (const setting of [...settings, ...(row.chips ?? []).map(chip => chip.settingId)]) {
    if (!Object.hasOwn(defaults, setting) && setting !== SUBSCRIPTION_CHANNEL_SETTINGS_SYNC_KEY) problems.push(`${where}: no setting ${setting}`)
  }
  const impact = getSettingPerformanceImpact(row.settingId ?? row.id)
  if (impact) result.performanceImpact = impact
  if (row.optionsFrom === 'appIcons') {
    delete result.optionsFrom
    result.options = APP_ICON_PRESETS.map(({ id, translationKey }) => ({
      value: id,
      labelKey: translationKey ? `Settings.Theme Settings.Base Theme.${translationKey}` : 'Settings.General Settings.Thumbnail Preference.Default',
    }))
  }
  if (result.options) result.options = result.options.map(option => compactOption(option, where))
  if (row.chips) {
    result.chips = row.chips.map(chip => {
      const compacted = compact(chip, where)
      addRule('row', chip.settingId, compacted.conditions)
      return compacted.result
    })
  }
  for (const list of ['buttons', 'exportFormats']) {
    if (row[list]) {
      result[list] = row[list].map(entry => {
        if (entry.confirm) compact(entry.confirm, where)
        return compact(entry, where).result
      })
    }
  }
  targets.push({
    row: row.id,
    ...place,
    labels: [
      row.labelKey, row.groupTitleKey, row.buttonLabelKey, row.warningKey,
      ...(row.chips ?? []).flatMap(chip => [chip.labelKey]),
      ...(row.buttons ?? []).flatMap(button => [button.labelKey, button.accessibleLabelKey]),
      ...(row.searchKeys ?? []),
    ].filter(Boolean).map(key => checkMessage(key, where)),
    ...(row.options && { options: row.options.map(option => option.labelKey).filter(Boolean).map(key => checkMessage(key, where)) }),
    settings: [...settings, ...(row.chips ?? []).map(chip => chip.settingId)],
    ...(row.icon && { icon: iconName(row.icon) }),
  })
  if (row.details) result.details = row.details.map(detail => compactRow(detail, { ...place, parent: row.id }))
  if (row.subpages) {
    result.subpages = row.subpages.map(subpage => ({
      ...compact(subpage, where).result,
      sections: subpage.sections.map(section => compactSection(section, { ...place, subpages: [...(place.subpages ?? []), subpage.id] })),
    }))
  }
  return result
}

function compactSection(section, place) {
  const { result, conditions } = compact(section, `${place.category}/${place.tab}/${section.id}`)
  addRule('section', section.id, conditions)
  targets.push({ section: section.id, ...place, labels: [checkMessage(section.titleKey, section.id)], settings: [], ...(section.icon && { icon: iconName(section.icon) }) })
  result.rows = section.rows.map(row => compactRow(row, place))
  return result
}

const categories = CATEGORIES.map(id => {
  const category = JSON.parse(read(`_scripts/android/settings/${id}.json`))
  const { result } = compact(category, id)
  result.tabs = category.tabs.map(tab => {
    const compacted = compact(tab, `${id}/${tab.id}`)
    addRule('tab', `${id}/${tab.id}`, compacted.conditions)
    return { ...compacted.result, sections: tab.sections.map(section => compactSection(section, { category: id, tab: tab.id })) }
  })
  return result
})

const quote = text => `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`
/** JSON as the source style writes it. */
function literal(value, indent) {
  if (typeof value === 'string') return quote(value)
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(item => literal(item, indent)).join(', ')}]`
  return `{ ${Object.entries(value).map(([name, item]) => `${name}: ${literal(item, indent)}`).join(', ')} }`
}

const ruleSource = kind => rules.filter(rule => rule.kind === kind).map(({ id, conditions }) => {
  const functions = Object.entries(conditions).map(([name, condition]) => {
    const parameters = condition.includes('flags.') ? condition.includes('getters.') ? '(getters, flags)' : '(_getters, flags)' : 'getters'
    return `${name}: ${parameters} => ${condition}`
  })
  return `  ${/^[\w$]+$/.test(id) ? id : quote(id)}: { ${functions.join(', ')} },`
}).join('\n')

const rulesText = `// @ts-check
// Generated by _scripts/android/settingsTree.mjs from _scripts/android/settings. Do not edit.

/** @typedef {{ platforms: string[], hasLivePlatforms: boolean, supportsYtDlp: boolean, television: boolean, supportsNotificationHistory: boolean, systemReducedMotion: boolean, tabletLayout: boolean, watchPageLayoutEditor: boolean }} RuleFlags */
/** @typedef {Partial<Record<'visibleWhen' | 'enabledWhen' | 'descriptionWhen' | 'tooltipWhen' | 'noticeWhen', (getters: any, flags: RuleFlags) => unknown>>} Rule */

/** @type {Record<string, Rule>} */
export const ROW_RULES = {
${ruleSource('row')}
}

/** @type {Record<string, Rule>} */
export const SECTION_RULES = {
${ruleSource('section')}
}

/** @type {Record<string, Rule>} */
export const TAB_RULES = {
${ruleSource('tab')}
}
`
const targetsText = `// @ts-check
// Generated by _scripts/android/settingsTree.mjs from _scripts/android/settings. Do not edit.

/**
 * Where each row and section is, and the messages that name it.
 * @type {{ row?: string, section?: string, category: string, tab: string, subpages?: string[], parent?: string, labels: string[], options?: string[], settings: string[], icon?: string }[]}
 */
export const SETTING_TARGETS = [
${targets.map(target => `  ${literal(target)},`).join('\n')}
]
`
/** The keys of the objects that the modules of the settings pages export under a name with this ending. */
function exportedNames(ending) {
  return readdirSync(path.join(root, 'src/nativeCore/api')).filter(file => /^settings[A-Z].*\.js$/.test(file)).sort().flatMap(file => {
    const [, body = ''] = read(`src/nativeCore/api/${file}`).match(new RegExp(`\\nexport const setting\\w+${ending} = \\{\\n([\\s\\S]*?)\\n\\}\\n`)) ?? []
    return [...body.matchAll(/^ {2}'(settings\.\w+)'/gm)].map(([, name]) => name)
  })
}

const namesText = `// @ts-check
// Generated by _scripts/android/settingsTree.mjs. Do not edit.

export const SETTING_METHODS = [
${exportedNames('Api').map(name => `  '${name}',`).join('\n')}
]

export const SETTING_SLICES = [
${exportedNames('Slices').map(name => `  '${name}',`).join('\n')}
]
`

const outputs = new Map([[TREE_FILE, JSON.stringify({ categories }) + '\n'], [RULES_FILE, rulesText], [TARGETS_FILE, targetsText], [NAMES_FILE, namesText]])

if (process.argv.includes('--check')) {
  for (const [file, text] of outputs) {
    let current = ''
    try { current = read(file) } catch {}
    if (current !== text) problems.push(`${file} is outdated, run node _scripts/android/settingsTree.mjs`)
  }
} else if (problems.length === 0) {
  for (const [file, text] of outputs) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
}
if (problems.length > 0) {
  console.error(problems.join('\n'))
  process.exit(1)
}
