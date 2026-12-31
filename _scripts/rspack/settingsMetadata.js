const path = require('path')
const { globSync, readFileSync } = require('fs')
const { babelParse, parse } = require('vue/compiler-sfc')
const { createDefaultSettings } = require('../../src/settingsDefaults.js')
const { getSettingPerformanceImpact } = require('../../src/renderer/helpers/settingsPerformanceImpact.js')
const { SETTINGS_SEARCH_SETTING_KEYS } = require('../../src/renderer/helpers/settings-search-config.js')
// The settings of 0.39.1, the last release before the app marked new ones. It stays as it is, so
// settings keep their mark until the user has seen them, however many releases that takes.
const baselineSettings = require('./baselineSettings.json')

const root = path.join(__dirname, '../..')

const MESSAGE_KEY_PATTERN = /\$?\bt\(\s*'([^']+)'/g
const ICON_PATTERN = /^\s*\[\s*'([a-z]+)'\s*,\s*'([^']+)'\s*\]\s*$/

// Settings components whose icon also stands for the settings inside them
const ICON_CONTAINERS = new Set(['FtSettingSelectRow', 'FtSettingSliderRow', 'FtSettingsRow', 'FtSettingsSection', 'FtSettingsSubpage'])

// Modules with the rows of a component, which the native Android app shares
const COMPONENT_MODULES = {
  'src/renderer/components/Settings/Data/DataSettings.vue': 'src/renderer/composables/useDataTransfer.js',
}

// Props and properties that name the setting of the label beside them
const SETTING_KEY_NAMES = ['setting', 'setting-key', 'performance-impact-key', 'settingKey', 'key']

/**
 * What the app shows about settings without rendering them.
 *
 * The icon of each setting by the message key of its label, so settings
 * search can show it without rendering the setting. Reads the labels and
 * icons written next to each other in the settings components. A setting
 * without an icon of its own, like a switch in a section, gets the icon of
 * the row or section around it. Settings search shows the category's icon
 * for the rest, such as settings whose label or icon is computed.
 *
 * The settings with a performance impact, also by the message key of their
 * label, and the message keys of the labels of each setting that is newer than
 * the baseline. Settings without a label are internal, so nothing marks them.
 * @returns {{
 *   icons: Record<string, [string, string]>,
 *   newSettings: Record<string, string[]>,
 *   tags: Record<string, 'performance'[]>
 * }}
 */
module.exports = function getSettingsMetadata() {
  /** @type {Record<string, [string, string]>} */
  const icons = {}
  /** @type {Record<string, [string, string]>} */
  const containerIcons = {}
  /** @type {Record<string, string>} */
  const settingKeys = Object.assign({}, ...Object.values(SETTINGS_SEARCH_SETTING_KEYS))
  const iconOf = expression => expression?.match(ICON_PATTERN)?.slice(1, 3)
  const keyOf = expression => expression?.match(/^\s*\$?t\(\s*'([^']+)'\s*\)\s*$/)?.[1]
  const add = (target, key, value) => {
    // The first one wins, like a setting's row before a button that reuses its label
    if (key && value && !Object.hasOwn(target, key)) target[key] = value
  }

  const files = globSync('src/renderer/components/{Settings/**/*,Ft*Settings*/**/*}.vue', { cwd: root }).sort()
  for (const file of files) {
    const { descriptor } = parse(readFileSync(path.join(root, file), 'utf8'), { filename: file })
    /** @type {Record<string, [string, string]>} */
    const boundIcons = {}

    const visit = (node, containerIcon) => {
      if (node.type === 1) {
        const bound = name => node.props.find(prop => prop.type === 7 && prop.name === 'bind' && prop.arg?.content === name)?.exp?.content
        const icon = iconOf(bound('icon'))
        add(icons, keyOf(bound('title')), icon)
        add(icons, keyOf(bound('label')), icon)
        // FtSelect labels itself with its placeholder
        if (node.tag === 'FtSelect') add(icons, keyOf(bound('placeholder')), icon)
        const settingKey = node.props.find(prop => prop.type === 6 && SETTING_KEY_NAMES.includes(prop.name))?.value?.content
        for (const name of ['title', 'label', 'placeholder']) add(settingKeys, keyOf(bound(name)), settingKey)
        if (icon && ICON_CONTAINERS.has(node.tag)) containerIcon = icon
        for (const prop of node.props) {
          const expression = prop.exp?.content ?? ''
          for (const [, key] of expression.matchAll(MESSAGE_KEY_PATTERN)) add(containerIcons, key, containerIcon)
          // A list of settings from the script, like the chips of a row
          if (containerIcon && /^\s*[A-Za-z_$][\w$]*\s*$/.test(expression)) add(boundIcons, expression.trim(), containerIcon)
        }
      } else if (node.type === 5) {
        for (const [, key] of (node.content?.content ?? '').matchAll(MESSAGE_KEY_PATTERN)) add(containerIcons, key, containerIcon)
      }
      node.children?.forEach(child => visit(child, containerIcon))
    }
    if (descriptor.template?.ast) visit(descriptor.template.ast, undefined)

    // Rows that templates render from lists, like { title: t('…'), icon: ['fas', '…'] }.
    // Lists that name only the glyph, like { label: t('…'), icon: 'font' }, render it from the solid pack.
    // Walks the template first, which names the lists that rows render, like their chips.
    const script = descriptor.scriptSetup ?? descriptor.script
    const sources = script ? [script.content] : []
    if (COMPONENT_MODULES[file]) sources.push(readFileSync(path.join(root, COMPONENT_MODULES[file]), 'utf8'))
    for (const source of sources) {
      const addAll = (code, icon) => {
        for (const [, key] of code.matchAll(MESSAGE_KEY_PATTERN)) add(containerIcons, key, icon)
      }
      const walk = (node) => {
        if (!node || typeof node.type !== 'string') return
        if (node.type === 'ObjectExpression') {
          const properties = node.properties.filter(property => property.type === 'ObjectProperty')
          const iconValue = properties.find(property => (property.key.name ?? property.key.value) === 'icon')?.value
          const icon = iconValue?.type === 'StringLiteral'
            ? ['fas', iconValue.value]
            : iconOf(iconValue && source.slice(iconValue.start, iconValue.end))
          const settingKey = properties.find(({ key, value }) => (
            value.type === 'StringLiteral' && SETTING_KEY_NAMES.includes(key.name ?? key.value)
          ))?.value.value
          for (const { value } of properties) {
            const key = keyOf(source.slice(value.start, value.end))
            add(icons, key, icon)
            add(settingKeys, key, settingKey)
          }
          // The settings in a row, like its chips
          addAll(source.slice(node.start, node.end), icon)
        } else if (node.type === 'CallExpression' && node.arguments[0]?.type === 'StringLiteral' && node.arguments[1]) {
          // Lists built by a function that takes the setting and its label, like chip('hideVideoViews', t('…'))
          const [{ value }, label] = node.arguments
          add(settingKeys, keyOf(source.slice(label.start, label.end)), value)
        } else if (node.type === 'VariableDeclarator' && Object.hasOwn(boundIcons, node.id.name)) {
          addAll(source.slice(node.start, node.end), boundIcons[node.id.name])
        }
        for (const [key, value] of Object.entries(node)) {
          if (key === 'loc' || key.endsWith('Comments')) continue
          if (Array.isArray(value)) value.forEach(walk)
          else if (value && typeof value === 'object') walk(value)
        }
      }
      walk(babelParse(source, { sourceType: 'module', plugins: ['typescript'] }).program)
    }
  }
  const settings = new Set(Object.keys(createDefaultSettings({ supportsLocalApi: true, isElectron: true })))
  baselineSettings.forEach(key => settings.delete(key))
  /** @type {Record<string, string[]>} */
  const newSettings = {}
  /** @type {Record<string, 'performance'[]>} */
  const tags = {}
  for (const [key, settingKey] of Object.entries(settingKeys)) {
    if (getSettingPerformanceImpact(settingKey)) tags[key] = ['performance']
    if (settings.has(settingKey)) (newSettings[settingKey] ??= []).push(key)
  }
  return { icons: { ...containerIcons, ...icons }, newSettings, tags }
}
