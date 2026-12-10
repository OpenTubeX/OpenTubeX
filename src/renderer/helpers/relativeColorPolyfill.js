// Relative colors, such as rgb(from var(--primary-color) r g b / 50%), need
// Chrome 119, which Android WebViews that the Play Store does not update can
// lack (_scripts/rspack/minimizers.js targets Chrome 111). The themes derive their fills
// and the text on them that way, so without them buttons, focus, selection and
// menus lose their colors. Lightning CSS cannot lower them, as they take their
// origin from custom properties.
//
// Where they are missing, this evaluates the custom properties of the document
// and of theme scopes, which every theme token is declared on, and applies the
// results in a stylesheet of its own. Styles must declare relative colors in
// custom properties on those elements, or give an element a
// data-relative-colors attribute that names the custom properties to evaluate
// on it, and otherwise give @supports fallbacks, which the
// opentubex/relative-color-fallback Stylelint rule checks. Import this before
// the app mounts.

// Code that only shares the theme helpers, such as tests, runs without CSS.
export const supportsRelativeColors = typeof CSS === 'undefined' || CSS.supports('color', 'rgb(from red r g b)')
const supported = supportsRelativeColors

const RELATIVE_COLOR = /\b(rgba?|oklch)\(\s*from\s/gi
const SCOPE_SELECTOR = '.themeScope'
const ELEMENT_SELECTOR = '[data-relative-colors]'
const TARGET_SELECTOR = `${SCOPE_SELECTOR}, ${ELEMENT_SELECTOR}`

/** @type {Set<string>} */
const propertyNames = new Set()
/** @type {WeakSet<CSSStyleSheet>} */
const scannedSheets = new WeakSet()
/** @type {Map<Element, string>} the rule this applies to each element */
const elementRules = new Map()
/** @type {HTMLStyleElement | null} */
let output = null
/** @type {HTMLElement | null} */
let probe = null
/** @type {Map<string, number[] | null>} */
const parsedColors = new Map()
/** @type {MutationObserver | null} */
let attributeObserver = null
let pendingAll = false
/** @type {Set<Element>} */
const pendingElements = new Set()
let scheduled = false
let nextScopeId = 0

const OBSERVED_ATTRIBUTES = ['class', 'style', 'data-system-theme', 'data-custom-theme', 'data-relative-colors']

/**
 * Applies the relative colors of these theme scopes, and of the document, at
 * once, for code that reads a color right after it creates a scope.
 * @param {Iterable<Element>} [scopes]
 */
export function refreshRelativeColors(scopes = []) {
  if (supported) return
  update(true, [...scopes])
}

if (!supported) install()

function install() {
  const start = () => {
    attributeObserver = new MutationObserver(records => {
      for (const { target } of records) {
        if (target === document.documentElement || target === document.body || isScope(target)) {
          pendingAll = true
        } else if (target instanceof Element) {
          pendingElements.add(target)
        }
      }
      schedule()
    })
    update(true)
    // Only additions and removals matter in the rest of the page, so the
    // observer leaves its many attribute changes alone.
    new MutationObserver(records => {
      for (const record of records) collectChanges(record)
      if (pendingAll || pendingElements.size > 0) schedule()
    }).observe(document.documentElement, { childList: true, subtree: true })
    // Lazily loaded styles bring their own custom properties.
    document.addEventListener('load', event => {
      if (event.target instanceof HTMLLinkElement) {
        pendingAll = true
        schedule()
      }
    }, true)
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      pendingAll = true
      schedule()
    })
  }
  if (document.body) {
    start()
  } else {
    document.addEventListener('DOMContentLoaded', start, { once: true })
  }
}

/** @param {Node} node */
function isScope(node) {
  return node instanceof Element && node.matches(SCOPE_SELECTOR)
}

/** @param {MutationRecord} record */
function collectChanges(record) {
  if (record.target === output || record.target.parentNode === output) return
  for (const node of record.addedNodes) {
    if (node === output || node === probe || !(node instanceof Element)) continue
    if (node instanceof HTMLStyleElement || node instanceof HTMLLinkElement) {
      pendingAll = true
      continue
    }
    if (isScope(node) || node.querySelector(SCOPE_SELECTOR)) pendingAll = true
    if (node.matches(ELEMENT_SELECTOR)) pendingElements.add(node)
    for (const element of node.querySelectorAll(ELEMENT_SELECTOR)) pendingElements.add(element)
  }
  for (const node of record.removedNodes) {
    if (node === output || node === probe || !(node instanceof Element)) continue
    if (node instanceof HTMLStyleElement || node instanceof HTMLLinkElement) pendingAll = true
    // Rules of removed elements go with the next update.
    else if (elementRules.size > 0 && (node.matches(TARGET_SELECTOR) || node.querySelector(TARGET_SELECTOR))) pendingElements.add(node)
  }
}

function schedule() {
  if (scheduled) return
  scheduled = true
  queueMicrotask(() => {
    scheduled = false
    const all = pendingAll
    const elements = [...pendingElements]
    pendingAll = false
    pendingElements.clear()
    update(all, elements)
  })
}

/**
 * @param {boolean} all whether the theme may have changed, so every element
 *   is evaluated again, instead of only these
 * @param {Element[]} [elements]
 */
function update(all, elements = []) {
  if (!document.body) return
  if (output === null) {
    output = document.createElement('style')
    output.dataset.relativeColorPolyfill = ''
  }
  if (all) collectPropertyNames()
  // Read the theme's own values, not the ones this applied last time. Single
  // elements only leave their own rules, which restyles nothing else.
  if (all && output.sheet) output.sheet.disabled = true

  const targets = all
    ? [document.documentElement, document.body, ...document.querySelectorAll(TARGET_SELECTOR), ...elements]
    : elements
  if (all) elementRules.clear()
  for (const element of new Set(targets)) {
    elementRules.delete(element)
    if (!element.isConnected) continue
    attributeObserver?.observe(element, { attributes: true, attributeFilter: OBSERVED_ATTRIBUTES })
    if (!all && element instanceof HTMLElement) delete element.dataset.relativeColorScope
    const rule = getRule(element)
    if (rule !== null) elementRules.set(element, rule)
  }
  for (const element of elementRules.keys()) {
    if (!element.isConnected) elementRules.delete(element)
  }

  const text = [...elementRules.values()].join('\n')
  if (output.textContent !== text) output.textContent = text
  if (!output.isConnected) document.head.append(output)
  if (all && output.sheet) output.sheet.disabled = false
}

/**
 * @param {Element} element
 * @returns {string | null}
 */
function getRule(element) {
  const style = getComputedStyle(element)
  const names = element === document.documentElement || element === document.body || isScope(element)
    ? propertyNames
    : (element.getAttribute('data-relative-colors') ?? '').split(/\s+/).filter(Boolean)
  const declarations = []
  for (const name of names) {
    const value = style.getPropertyValue(name)
    if (!value || !value.includes('from')) continue
    RELATIVE_COLOR.lastIndex = 0
    if (!RELATIVE_COLOR.test(value)) continue
    const resolved = resolveRelativeColors(value)
    if (resolved !== null) declarations.push(`${name}: ${resolved} !important;`)
  }
  return declarations.length === 0 ? null : `${getSelector(element)} { ${declarations.join(' ')} }`
}

/** @param {Element} element */
function getSelector(element) {
  if (element === document.documentElement) return ':root'
  if (element === document.body) return 'body'
  if (!(element instanceof HTMLElement)) return ':not(*)'
  element.dataset.relativeColorScope ??= String(nextScopeId++)
  return `[data-relative-color-scope="${element.dataset.relativeColorScope}"]`
}

function collectPropertyNames() {
  for (const sheet of document.styleSheets) {
    if (scannedSheets.has(sheet) || sheet.ownerNode === output) continue
    let rules
    try {
      rules = sheet.cssRules
    } catch {
      // Cross-origin sheets cannot be read, and the app has none with tokens.
      continue
    }
    scannedSheets.add(sheet)
    collectFromRules(rules)
  }
  for (const element of [document.documentElement, document.body]) {
    collectFromStyle(element.style)
  }
}

/** @param {CSSRuleList} rules */
function collectFromRules(rules) {
  for (const rule of rules) {
    if ('style' in rule && rule.style instanceof CSSStyleDeclaration) collectFromStyle(rule.style)
    if ('cssRules' in rule && rule.cssRules) collectFromRules(/** @type {CSSRuleList} */ (rule.cssRules))
  }
}

/** @param {CSSStyleDeclaration} style */
function collectFromStyle(style) {
  for (let index = 0; index < style.length; index++) {
    const name = style[index]
    if (name.startsWith('--')) propertyNames.add(name)
  }
}

/**
 * Replaces the relative colors in a value, innermost first, with the colors
 * they describe. Returns null when one of them cannot be evaluated.
 * @param {string} value
 * @returns {string | null}
 */
export function resolveRelativeColors(value) {
  let result = value
  for (;;) {
    RELATIVE_COLOR.lastIndex = 0
    let match
    let last = null
    while ((match = RELATIVE_COLOR.exec(result)) !== null) last = match
    if (last === null) return result
    const open = last.index + last[0].indexOf('(')
    const close = findClosingParenthesis(result, open)
    if (close === -1) return null
    const resolved = evaluateRelativeColor(last[1].toLowerCase(), result.slice(open + 1, close))
    if (resolved === null) return null
    result = result.slice(0, last.index) + resolved + result.slice(close + 1)
  }
}

/**
 * @param {string} text
 * @param {number} open index of the opening parenthesis
 */
function findClosingParenthesis(text, open) {
  let depth = 0
  for (let index = open; index < text.length; index++) {
    if (text[index] === '(') depth++
    else if (text[index] === ')' && --depth === 0) return index
  }
  return -1
}

/**
 * @param {string} name rgb, rgba or oklch
 * @param {string} body the arguments, starting with `from`
 * @returns {string | null}
 */
function evaluateRelativeColor(name, body) {
  const parts = splitTopLevel(body.trim())
  if (parts[0]?.toLowerCase() !== 'from' || parts.length < 5) return null
  const origin = parseColor(parts[1])
  if (origin === null) return null
  const slash = parts.indexOf('/')
  const channels = slash === -1 ? parts.slice(2) : parts.slice(2, slash)
  const alphaExpression = slash === -1 ? null : parts.slice(slash + 1).join(' ')
  if (channels.length !== 3 || (slash !== -1 && !alphaExpression)) return null

  const [r, g, b, alpha] = origin
  try {
    if (name === 'oklch') {
      const [l, c, h] = srgbToOklch(r, g, b)
      const keywords = { l, c, h, alpha }
      const values = [
        evaluateExpression(channels[0], keywords, 1),
        evaluateExpression(channels[1], keywords, 0.4),
        evaluateExpression(channels[2], keywords, 1),
      ]
      const a = alphaExpression === null ? alpha : evaluateExpression(alphaExpression, keywords, 1)
      return `oklch(${values.map(formatNumber).join(' ')} / ${formatNumber(a)})`
    }
    const keywords = { r: r * 255, g: g * 255, b: b * 255, alpha }
    const values = channels.map(channel => evaluateExpression(channel, keywords, 255))
    const a = alphaExpression === null ? alpha : evaluateExpression(alphaExpression, keywords, 1)
    return `rgb(${values.map(formatNumber).join(' ')} / ${formatNumber(a)})`
  } catch {
    return null
  }
}

/** @param {number} value */
function formatNumber(value) {
  return Number.isFinite(value) ? String(Math.round(value * 1e6) / 1e6) : '0'
}

/**
 * Splits at whitespace and slashes outside parentheses.
 * @param {string} text
 */
function splitTopLevel(text) {
  const parts = []
  let depth = 0
  let current = ''
  for (const character of text) {
    if (character === '(') depth++
    else if (character === ')') depth--
    if (depth === 0 && (/\s/.test(character) || character === '/')) {
      if (current) parts.push(current)
      if (character === '/') parts.push('/')
      current = ''
      continue
    }
    current += character
  }
  if (current) parts.push(current)
  return parts
}

/**
 * Resolves any color the engine supports to sRGB channels from 0 to 1, which
 * may lie outside that range, and alpha.
 * @param {string} text
 * @returns {number[] | null}
 */
function parseColor(text) {
  if (parsedColors.has(text)) return parsedColors.get(text) ?? null
  let color = parseComputedColor(text)
  if (color === null) {
    probe ??= document.createElement('i')
    probe.style.color = ''
    probe.style.color = text
    if (probe.style.color === '') {
      color = null
    } else {
      // Unlike the element of a theme scope, it never reaches the observer's attributes.
      probe.hidden = true
      document.documentElement.append(probe)
      color = parseComputedColor(getComputedStyle(probe).color)
      probe.remove()
    }
  }
  if (parsedColors.size > 2000) parsedColors.clear()
  parsedColors.set(text, color)
  return color
}

/**
 * The formats getComputedStyle() returns, and the ones this writes.
 * @param {string} text
 * @returns {number[] | null}
 */
function parseComputedColor(text) {
  const match = /^\s*(rgba?|oklch|color)\(([^()]*)\)\s*$/i.exec(text)
  if (!match) {
    const hex = /^\s*#([\da-f]{3,8})\s*$/i.exec(text)?.[1]
    if (!hex || hex.length === 5 || hex.length === 7) return null
    const digits = hex.length <= 4 ? [...hex].map(digit => digit + digit) : hex.match(/../g)
    const [r, g, b, a = 255] = digits.map(digit => parseInt(digit, 16))
    return [r / 255, g / 255, b / 255, a / 255]
  }
  const name = match[1].toLowerCase()
  const parts = match[2].split(/[\s,/]+/).filter(Boolean)
  if (name === 'color') {
    if (parts[0] !== 'srgb') return null
    parts.shift()
  }
  const numbers = parts.map((part, index) => {
    if (part === 'none') return 0
    const value = parseFloat(part)
    if (name === 'oklch' && index === 2) return toDegrees(value, part)
    if (!part.endsWith('%')) return value
    if (index === 3) return value / 100
    if (name === 'oklch') return value / 100 * (index === 0 ? 1 : 0.4)
    return value / 100 * (name === 'color' ? 1 : 255)
  })
  if (numbers.length < 3 || numbers.some(Number.isNaN)) return null
  const alpha = numbers[3] ?? 1
  if (name === 'oklch') return [...oklchToSrgb(numbers[0], numbers[1], numbers[2]), alpha]
  if (name === 'color') return [numbers[0], numbers[1], numbers[2], alpha]
  return [numbers[0] / 255, numbers[1] / 255, numbers[2] / 255, alpha]
}

/**
 * @param {number} value
 * @param {string} text the value with its unit
 */
function toDegrees(value, text) {
  const unit = /[a-z]*$/i.exec(text)?.[0].toLowerCase()
  switch (unit) {
    case 'rad': return value * 180 / Math.PI
    case 'turn': return value * 360
    case 'grad': return value * 0.9
    default: return value
  }
}

/** @param {number} value */
function toLinear(value) {
  const magnitude = Math.abs(value)
  const linear = magnitude <= 0.04045 ? magnitude / 12.92 : ((magnitude + 0.055) / 1.055) ** 2.4
  return Math.sign(value) * linear
}

/** @param {number} value */
function fromLinear(value) {
  const magnitude = Math.abs(value)
  const gamma = magnitude <= 0.0031308 ? magnitude * 12.92 : 1.055 * magnitude ** (1 / 2.4) - 0.055
  return Math.sign(value) * gamma
}

/**
 * @param {number} r
 * @param {number} g
 * @param {number} b
 */
export function srgbToOklch(r, g, b) {
  const [lr, lg, lb] = [toLinear(r), toLinear(g), toLinear(b)]
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  const lightness = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s
  const bAxis = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
  const chroma = Math.hypot(a, bAxis)
  // An achromatic color has no hue, which relative colors read as 0.
  const hue = chroma < 1e-4 ? 0 : (Math.atan2(bAxis, a) * 180 / Math.PI + 360) % 360
  return [lightness, chroma, hue]
}

/**
 * @param {number} lightness
 * @param {number} chroma
 * @param {number} hue in degrees
 */
export function oklchToSrgb(lightness, chroma, hue) {
  const radians = hue * Math.PI / 180
  const a = chroma * Math.cos(radians)
  const b = chroma * Math.sin(radians)
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.2914855480 * b) ** 3
  return [
    fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s),
  ]
}

/**
 * Evaluates a channel of a relative color: a number, a percentage of the
 * channel's reference range, a channel keyword, or calc(), min(), max(),
 * clamp(), round(), abs() and sign() of them.
 * @param {string} text
 * @param {Record<string, number>} keywords
 * @param {number} percentReference what 100% stands for in this channel
 */
export function evaluateExpression(text, keywords, percentReference) {
  const tokens = tokenize(text)
  let position = 0

  const peek = () => tokens[position]
  const next = () => tokens[position++]
  const expect = (/** @type {string} */ value) => {
    if (next() !== value) throw new SyntaxError(`Expected ${value} in ${text}`)
  }

  const parseSum = () => {
    let value = parseProduct()
    while (peek() === '+' || peek() === '-') {
      value = next() === '+' ? value + parseProduct() : value - parseProduct()
    }
    return value
  }
  const parseProduct = () => {
    let value = parseUnary()
    while (peek() === '*' || peek() === '/') {
      value = next() === '*' ? value * parseUnary() : value / parseUnary()
    }
    return value
  }
  const parseUnary = () => {
    if (peek() === '-') {
      next()
      return -parseUnary()
    }
    if (peek() === '+') next()
    return parsePrimary()
  }
  const parseArguments = () => {
    const values = []
    if (peek() === ')') {
      next()
      return values
    }
    for (;;) {
      values.push(parseSum())
      const separator = next()
      if (separator === ')') return values
      if (separator !== ',') throw new SyntaxError(`Unexpected ${separator} in ${text}`)
    }
  }
  const parsePrimary = () => {
    const token = next()
    if (token === undefined) throw new SyntaxError(`Unexpected end of ${text}`)
    if (token === '(') {
      const value = parseSum()
      expect(')')
      return value
    }
    const number = /^(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|deg|rad|turn|grad)?$/i.exec(token)
    if (number) {
      const value = Number(number[1])
      return number[2] === '%' ? value / 100 * percentReference : toDegrees(value, token)
    }
    const lower = token.toLowerCase()
    if (lower.endsWith('(')) {
      const name = lower.slice(0, -1)
      if (name === 'round') {
        let strategy = 'nearest'
        if (['nearest', 'up', 'down', 'to-zero'].includes(peek())) {
          strategy = next()
          expect(',')
        }
        const [value, step = 1] = parseArguments()
        return roundTo(value, step, strategy)
      }
      const values = parseArguments()
      switch (name) {
        case 'calc': return values[0]
        case 'min': return Math.min(...values)
        case 'max': return Math.max(...values)
        case 'clamp': return Math.max(values[0], Math.min(values[1], values[2]))
        case 'abs': return Math.abs(values[0])
        case 'sign': return Math.sign(values[0])
        default: throw new SyntaxError(`Unsupported function ${name} in ${text}`)
      }
    }
    if (lower === 'none') return 0
    if (lower in keywords) return keywords[lower]
    throw new SyntaxError(`Unknown ${token} in ${text}`)
  }

  const value = parseSum()
  if (position !== tokens.length) throw new SyntaxError(`Unexpected ${peek()} in ${text}`)
  return value
}

/**
 * @param {number} value
 * @param {number} step
 * @param {string} strategy
 */
function roundTo(value, step, strategy) {
  if (step === 0) return NaN
  const quotient = value / step
  switch (strategy) {
    case 'up': return Math.ceil(quotient) * step
    case 'down': return Math.floor(quotient) * step
    case 'to-zero': return Math.trunc(quotient) * step
    default: return Math.round(quotient) * step
  }
}

/** @param {string} text */
function tokenize(text) {
  const tokens = []
  const pattern = /\s*(?:([a-z-]+\()|(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:%|[a-z]+)?)|([a-z-]+)|([()+*/,])|(-))/giy
  let match
  while (pattern.lastIndex < text.length) {
    const start = pattern.lastIndex
    match = pattern.exec(text)
    if (match === null) {
      if (/^\s*$/.test(text.slice(start))) break
      throw new SyntaxError(`Cannot read ${text}`)
    }
    const token = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5]
    // A sign directly before a number belongs to it only where an operand starts.
    if (match[2]?.startsWith('-') && tokens.length > 0 && !['(', ',', '+', '-', '*', '/'].includes(tokens.at(-1)) && !tokens.at(-1).endsWith('(')) {
      tokens.push('-', match[2].slice(1))
      continue
    }
    tokens.push(token)
  }
  return tokens
}
