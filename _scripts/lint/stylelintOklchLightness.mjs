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
const TOKEN = /\s*(?:(?<number>(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(?<unit>%|[a-z]+)?|(?<name>-{0,2}[a-z_][\w-]*)(?<call>\()?|(?<symbol>[-+*/(),]))/giy

/**
 * Splits a lightness expression into tokens with their offsets.
 * @param {string} text
 */
function tokenize(text) {
  text = text.trimEnd()
  const tokens = []
  TOKEN.lastIndex = 0
  let match
  while (TOKEN.lastIndex < text.length && (match = TOKEN.exec(text))) {
    const { number, unit, name, call, symbol } = match.groups
    const index = match.index + match[0].length - match[0].trimStart().length
    if (number !== undefined) tokens.push({ type: unit ? 'dimension' : 'number', text: number, index })
    else if (name !== undefined) tokens.push({ type: call ? 'call' : 'name', text: name.toLowerCase(), index })
    else tokens.push({ type: symbol, text: symbol, index })
  }
  return TOKEN.lastIndex >= text.length ? tokens : null
}

/**
 * Finds numbers that are added to, subtracted from, or compared with `l`.
 * Each part of the expression is on the lightness scale (`l`, or a number
 * times var(--oklch-l)), a plain number, or unknown. A plain number in a sum
 * or comparison with a lightness needs scaling; a factor or divisor of one
 * does not, as it scales both lightness scales alike.
 * @param {string} text
 * @returns {{ text: string, index: number }[]}
 */
function unscaledNumbers(text) {
  const tokens = tokenize(text)
  if (!tokens) return []
  const reported = []
  let position = 0
  const peek = () => tokens[position]
  const take = type => peek()?.type === type ? tokens[position++] : null
  const unknown = () => ({ kind: 'unknown', numbers: [] })

  /** Combines the operands of a sum or comparison. */
  const combine = operands => {
    if (operands.some(operand => operand.kind === 'lightness')) {
      // Scaling one number of a product scales all of it. An unknown operand
      // passes on the numbers it was compared or summed with.
      for (const operand of operands) {
        if (operand.kind === 'number' && operand.numbers.length > 0) reported.push(operand.numbers[0])
        else if (operand.kind === 'unknown') reported.push(...operand.numbers)
      }
      return { kind: 'lightness', numbers: [] }
    }
    if (operands.some(operand => operand.kind === 'unknown')) {
      return { kind: 'unknown', numbers: operands.flatMap(operand => operand.kind === 'number' ? operand.numbers.slice(0, 1) : operand.numbers) }
    }
    return { kind: 'number', numbers: operands.flatMap(operand => operand.numbers) }
  }

  /** Skips a function call's arguments, returning their text. */
  const skipCall = () => {
    const start = position
    for (let depth = 1; position < tokens.length; position++) {
      const { type } = tokens[position]
      if (type === '(' || type === 'call') depth++
      else if (type === ')' && --depth === 0) break
    }
    return tokens.slice(start, position++).map(token => token.text).join('')
  }

  const factor = () => {
    if (take('-') || take('+')) return factor()
    const token = tokens[position++]
    if (!token) return unknown()
    if (token.type === 'number') return { kind: 'number', numbers: Number(token.text) === 0 ? [] : [token] }
    if (token.type === 'name') return token.text === 'l' ? { kind: 'lightness', numbers: [] } : unknown()
    if (token.type === '(') {
      const inner = sum()
      take(')')
      return inner
    }
    if (token.type === 'call') {
      if (token.text === 'var') {
        const name = take('name')?.text
        // A fallback is a lightness of its own when the property is unset.
        if (take(',')) sum()
        if (!take(')')) skipCall()
        return name === '--oklch-l' ? { kind: 'lightness', numbers: [] } : unknown()
      }
      if (!['calc', 'min', 'max', 'clamp'].includes(token.text)) {
        skipCall()
        return unknown()
      }
      const operands = [sum()]
      while (take(',')) operands.push(sum())
      take(')')
      return combine(operands)
    }
    return unknown()
  }

  const product = () => {
    let left = factor()
    while (peek()?.type === '*' || peek()?.type === '/') {
      const divide = tokens[position++].type === '/'
      const right = factor()
      if (left.kind === 'unknown' || right.kind === 'unknown') {
        // An unknown group keeps the numbers it compares through a factor, but
        // a number beside an unknown value may itself be a factor, and a
        // lightness factor such as var(--oklch-l) scales the whole group.
        // Dividing by one does not.
        const scaled = left.kind === 'lightness' || (!divide && right.kind === 'lightness')
        left = { kind: 'unknown', numbers: scaled ? [] : [left, right].filter(side => side.kind === 'unknown').flatMap(side => side.numbers) }
      } else if (left.kind === 'number' && right.kind === 'number') {
        left = { kind: 'number', numbers: [...left.numbers, ...right.numbers] }
      } else if (right.kind === 'number' || (!divide && left.kind === 'number')) {
        // A lightness times or divided by a number stays a lightness.
        left = { kind: 'lightness', numbers: [] }
      } else {
        left = unknown()
      }
    }
    return left
  }

  const sum = () => {
    const operands = [product()]
    while (take('+') || take('-')) operands.push(product())
    return operands.length === 1 ? operands[0] : combine(operands)
  }

  sum()
  return reported
}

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
      if (!lightness) continue
      for (const number of unscaledNumbers(lightness.text)) {
        const index = valueIndex + lightness.index + number.index
        stylelint.utils.report({
          ruleName,
          result,
          node: decl,
          message: messages.rejected(number.text),
          index,
          endIndex: index + number.text.length
        })
      }
    }
  })
}

rule.ruleName = ruleName
rule.messages = messages

export default stylelint.createPlugin(ruleName, rule)
