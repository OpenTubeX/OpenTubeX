const path = require('path')
const { globSync, readFileSync } = require('fs')
const { babelParse, parse } = require('vue/compiler-sfc')

const root = path.join(__dirname, '../..')

const MESSAGE_KEY_PATTERN = /\$?\bt\(\s*'([^']+)'/g
const ICON_PATTERN = /^\s*\[\s*'([a-z]+)'\s*,\s*'([^']+)'\s*\]\s*$/

// Settings components whose icon also stands for the settings inside them
const ICON_CONTAINERS = new Set(['FtSettingSelectRow', 'FtSettingSliderRow', 'FtSettingsRow', 'FtSettingsSection', 'FtSettingsSubpage'])

/**
 * The icon of each setting by the message key of its label, so settings
 * search can show it without rendering the setting. Reads the labels and
 * icons written next to each other in the settings components. A setting
 * without an icon of its own, like a switch in a section, gets the icon of
 * the row or section around it. Settings search shows the category's icon
 * for the rest, such as settings whose label or icon is computed.
 * @returns {Record<string, [string, string]>}
 */
module.exports = function getSettingsSearchIcons() {
  /** @type {Record<string, [string, string]>} */
  const icons = {}
  /** @type {Record<string, [string, string]>} */
  const containerIcons = {}
  const iconOf = expression => expression?.match(ICON_PATTERN)?.slice(1, 3)
  const keyOf = expression => expression?.match(/^\s*\$?t\(\s*'([^']+)'\s*\)\s*$/)?.[1]
  const add = (target, key, icon) => {
    // The first one wins, like a setting's row before a button that reuses its label
    if (key && icon && !Object.hasOwn(target, key)) target[key] = icon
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
    if (script) {
      const source = script.content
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
          for (const { value } of properties) add(icons, keyOf(source.slice(value.start, value.end)), icon)
          // The settings in a row, like its chips
          addAll(source.slice(node.start, node.end), icon)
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
  return { ...containerIcons, ...icons }
}
