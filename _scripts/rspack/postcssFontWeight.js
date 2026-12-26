const KEYWORD_WEIGHTS = { normal: '400', bold: '700' }
const NUMBER = /^\d+(?:\.\d+)?$/

/**
 * Adds `--font-weight-adjustment` to every absolute `font-weight`, so that the
 * system's Bold Text setting, which WebViews ignore, makes all text heavier like
 * it does in native apps. boot.js sets it on Android, iosBoldText.js on iOS.
 * Browsers clamp the sum to 1000.
 * Relative and global keywords (`bolder`, `inherit`) follow the adjusted
 * weights already, and `@font-face` keeps the weights its files have.
 * @type {import('postcss').PluginCreator<void>}
 */
const fontWeight = () => ({
  postcssPlugin: 'opentubex-font-weight',
  Declaration: {
    'font-weight': (declaration) => {
      if (declaration.parent?.type === 'atrule' && declaration.parent.name === 'font-face') return
      const value = declaration.value.trim().toLowerCase()
      const weight = KEYWORD_WEIGHTS[value] ?? (NUMBER.test(value) ? value : null)
      if (weight) declaration.value = `calc(${weight} + var(--font-weight-adjustment, 0))`
    }
  }
})
fontWeight.postcss = true

module.exports = fontWeight
