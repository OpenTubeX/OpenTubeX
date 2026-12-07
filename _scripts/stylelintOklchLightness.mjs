// Older Chromium, such as Android WebView 119 on devices without Play Store
// updates, resolves the `l` keyword of a relative oklch() or oklab() color on a
// 0 to 100 scale and divides the lightness it computes from it by 100. Other
// numbers in that expression keep the 0 to 1 scale, so `min(l, 0.5)` comes out
// as 0.5% lightness, nearly black. oklchLightnessScale.js sets --oklch-l to 100
// there and leaves it at 1 elsewhere, so a number multiplied by it means the
// same lightness in every engine. A lightness without `l`, and a number that
// multiplies or divides it, need no scaling.
import stylelint from 'stylelint'

const ruleName = 'opentubex/oklch-lightness-scale'

const messages = stylelint.utils.ruleMessages(ruleName, {
  rejected: number =>
    `Unscaled number (${number}) next to \`l\` in a relative oklch() or oklab() lightness. Write ${number} * var(--oklch-l), since older Android WebViews compute that lightness on a 0 to 100 scale.`
})

const RELATIVE_COLOR = /\b(?:oklch|oklab)\(\s*from\s/gi
// Unitless numbers that are not part of a name, a hex color, or a dimension.
const NUMBER = /(?<![\w.#-])\d*\.?\d+(?![\w.%(])/g
const SCALED = /^\s*\*\s*var\(\s*--oklch-l\s*\)/
// A factor or divisor, as in `l * 0.8`, scales both lightness scales alike.
const FACTOR_BEFORE = /[*/]\s*$/
const FACTOR_AFTER = /^\s*[*/]/
const L_KEYWORD = /(?<![\w-])l(?![\w-])/

/**
 * The top-level arguments of the function call that opens at `start`.
 * @param {string} value
 * @param {number} start index just after the opening parenthesis
 * @returns {{ text: string, index: number }[]}
 */
function argumentsAt(value, start) {
  const parts = []
  let depth = 0
  let partStart = start
  for (let index = start; index < value.length; index++) {
    const character = value[index]
    if (character === '(') {
      depth++
    } else if (character === ')') {
      if (depth === 0) {
        parts.push({ text: value.slice(partStart, index), index: partStart })
        break
      }
      depth--
    } else if (depth === 0 && /\s/.test(character)) {
      parts.push({ text: value.slice(partStart, index), index: partStart })
      partStart = index + 1
    }
  }
  return parts.filter(({ text }) => text)
}

/** @type {import('stylelint').Rule} */
const rule = primary => (root, result) => {
  if (!stylelint.utils.validateOptions(result, ruleName, { actual: primary, possible: [true] })) return

  root.walkDecls(decl => {
    const valueIndex = decl.prop.length + (decl.raws.between ?? ':').length
    for (const match of decl.value.matchAll(RELATIVE_COLOR)) {
      // from, the origin color, then the lightness channel
      const lightness = argumentsAt(decl.value, decl.value.indexOf('(', match.index) + 1)[2]
      if (!lightness || !L_KEYWORD.test(lightness.text)) continue
      for (const number of lightness.text.matchAll(NUMBER)) {
        const before = lightness.text.slice(0, number.index)
        const after = lightness.text.slice(number.index + number[0].length)
        if (Number(number[0]) === 0 || SCALED.test(after) || FACTOR_BEFORE.test(before) || FACTOR_AFTER.test(after)) continue
        const index = valueIndex + lightness.index + number.index
        stylelint.utils.report({
          ruleName,
          result,
          node: decl,
          message: messages.rejected(number[0]),
          index,
          endIndex: index + number[0].length
        })
      }
    }
  })
}

rule.ruleName = ruleName
rule.messages = messages

export default stylelint.createPlugin(ruleName, rule)
