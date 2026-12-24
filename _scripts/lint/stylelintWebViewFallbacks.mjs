// The renderer also runs in Android WebViews from MIN_CHROME_VERSION in
// _scripts/rspack/minimizers.js (Chrome 111). Lightning CSS lowers most newer CSS for
// them, but not these, which the WebViews drop without a fallback:
// - relative colors (Chrome 119), whose origin is usually a custom property
// - rules naming :popover-open (Chrome 114), even inside :is()
// - subgrid (Chrome 117) and cap units (Chrome 118)
// - linear() easings (Chrome 113) and if() (Chrome 137)
import stylelint from 'stylelint'

const RELATIVE_COLOR = /\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(\s*from\s/gi
const HAS_RELATIVE_COLOR = new RegExp(RELATIVE_COLOR.source, 'i')
// A support test of color with a relative color, such as
// (color: rgb(from red r g b)) or (color: light-dark(rgb(from …), red)).
const RELATIVE_COLOR_TEST = /\(\s*color\s*:\s*(?:light-dark\(\s*)?(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(\s*from\s/i
// The functions relativeColorPolyfill.js evaluates.
const POLYFILLED_FUNCTION = /^(?:rgba?|oklch)$/i
// The native pseudo-class, not the popover polyfill's escaped class.
const POPOVER_OPEN = /(?<!\\):popover-open\b/
const LINEAR_EASING = /(?<![\w-])linear\(/i
// Combined with other conditions, it could be false without linear(), too.
const NO_LINEAR_EASING_QUERY = /^not\s+\(\s*(?:transition|animation)-timing-function\s*:\s*linear\([^()]*\)\s*\)$/i
// The queries of CSS if(), as Sass has a function of the same name.
const CSS_IF = /(?<![\w-])if\(\s*(?:not\s+)?\(*(?:style|media|supports)\(/i
const NEEDS_PRECEDING_FALLBACK = new RegExp(`(?<![\\w-])subgrid(?![\\w-])|\\d(?:\\.\\d+)?r?cap(?![\\w-])|${LINEAR_EASING.source}|${CSS_IF.source}`, 'i')

/**
 * The @supports block around a node that requires relative colors, such as
 * @supports (color: rgb(from red r g b)), but not one that `or` or a negation
 * can enable without them.
 * @param {import('postcss').Node} node
 * @returns {import('postcss').AtRule | null}
 */
function relativeColorSupports(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === 'atrule' && parent.name === 'supports' && !/\b(?:not|or)\b/i.test(parent.params) &&
      RELATIVE_COLOR_TEST.test(parent.params)) {
      return /** @type {import('postcss').AtRule} */ (parent)
    }
  }
  return null
}

/**
 * The at-rules and nesting rules around a node, such as
 * `media (width > 680px)` and `.parent`, leaving out one @supports block.
 * @param {import('postcss').Node | undefined} node
 * @param {import('postcss').AtRule} [skipped]
 */
function context(node, skipped) {
  const names = []
  for (let parent = node?.parent; parent; parent = parent.parent) {
    if (parent === skipped) continue
    if (parent.type === 'atrule') names.push(`@${parent.name} ${parent.params}`)
    else if (parent.type === 'rule') names.push(/** @type {import('postcss').Rule} */ (parent).selector)
  }
  return names.join('|')
}

/**
 * Whether a declaration of the same property without a relative color comes
 * first, under the same conditions: in the rule around a nested @supports, or
 * in an earlier rule with the same selector beside the @supports block, in
 * the same at-rules and nesting rules.
 * @param {import('postcss').Declaration} decl
 * @param {import('postcss').AtRule} supports
 */
function hasFallback(decl, supports) {
  const isFallback = (/** @type {import('postcss').ChildNode} */ node) =>
    node.type === 'decl' && node.prop === decl.prop && !HAS_RELATIVE_COLOR.test(node.value)
  // A declaration directly in a nested @supports applies to the rule around it.
  if (decl.parent === supports && supports.parent?.type === 'rule') {
    return /** @type {import('postcss').Rule} */ (supports.parent).nodes
      .slice(0, supports.parent.index(supports))
      .some(isFallback)
  }
  const enhanced = closestRule(decl)
  const selector = enhanced?.selector
  // The rules between the @supports block and the declaration must match too.
  const supportsContext = context(enhanced, supports)
  const supportsStart = supports.source?.start?.offset ?? Infinity
  let found = false
  decl.root().walkRules(rule => {
    if (found || rule.selector !== selector || (rule.source?.start?.offset ?? Infinity) >= supportsStart) return
    if (context(rule) !== supportsContext) return
    found = rule.nodes.some(isFallback)
  })
  return found
}

/**
 * Splits a selector list at its top-level commas, outside strings and
 * parentheses.
 * @param {string} selector
 */
function splitSelectorList(selector) {
  const parts = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let index = 0; index < selector.length; index++) {
    const character = selector[index]
    if (character === '\\') {
      index++
    } else if (quote) {
      if (character === quote) quote = ''
    } else if (character === '"' || character === "'") {
      quote = character
    } else if (character === '(') {
      depth++
    } else if (character === ')') {
      depth = Math.max(0, depth - 1)
    } else if (character === ',' && depth === 0) {
      parts.push(selector.slice(start, index))
      start = index + 1
    }
  }
  parts.push(selector.slice(start))
  return parts.map(part => part.trim())
}

/**
 * Whether every selector of a rule targets an element marked with
 * data-relative-colors itself, not its descendants.
 * @param {string} selector
 */
function targetsMarkedElements(selector) {
  return splitSelectorList(selector).every(part => {
    // The marker counts only outside pseudo-classes such as :not() and :is(),
    // which can match elements without it.
    const subject = part.replace(/:[\w-]+\((?:[^()]|\([^()]*\))*\)/g, '')
    return /\[data-relative-colors\][^\s>+~]*$/.test(subject)
  })
}

/** @param {import('postcss').Node} node */
function closestRule(node) {
  let parent = node.parent
  while (parent && parent.type !== 'rule') parent = parent.parent
  return /** @type {import('postcss').Rule | undefined} */ (parent)
}

const relativeColorName = 'opentubex/relative-color-fallback'
const relativeColorMessages = stylelint.utils.ruleMessages(relativeColorName, {
  rejected: 'WebViews before Chrome 119 lack relative colors. Declare it as a theme token in themes.css, which relativeColorPolyfill.js resolves, and use that as a fallback, with the relative color in @supports (color: rgb(from red r g b)).',
  unpolyfilled: 'relativeColorPolyfill.js only resolves relative rgb() and oklch() colors. Use one of them, or put this one in @supports (color: rgb(from red r g b)) after a fallback.',
  noFallback: prop => `Declare ${prop} without a relative color before this @supports block, as WebViews before Chrome 119 skip it.`
})

/** @type {import('stylelint').Rule} */
const relativeColorRule = primary => (root, result) => {
  if (!stylelint.utils.validateOptions(result, relativeColorName, { actual: primary, possible: [true] })) return
  const isThemes = /[\\/]src[\\/]renderer[\\/]themes\.css$/.test(root.source?.input.file ?? '')

  root.walkDecls(decl => {
    const functions = [...decl.value.matchAll(RELATIVE_COLOR)].map(match => match[1])
    if (functions.length === 0) return
    const supports = relativeColorSupports(decl)
    if (supports) {
      if (!hasFallback(decl, supports)) {
        stylelint.utils.report({ ruleName: relativeColorName, result, node: decl, message: relativeColorMessages.noFallback(decl.prop), word: decl.value })
      }
      return
    }
    // Theme tokens, and the custom properties that elements name for the polyfill.
    if (decl.prop.startsWith('--') && (isThemes || targetsMarkedElements(closestRule(decl)?.selector ?? ''))) {
      if (functions.every(name => POLYFILLED_FUNCTION.test(name))) return
      stylelint.utils.report({ ruleName: relativeColorName, result, node: decl, message: relativeColorMessages.unpolyfilled, word: decl.value })
      return
    }
    stylelint.utils.report({ ruleName: relativeColorName, result, node: decl, message: relativeColorMessages.rejected, word: decl.value })
  })
}
relativeColorRule.ruleName = relativeColorName
relativeColorRule.messages = relativeColorMessages

const popoverOpenName = 'opentubex/popover-open-alone'
const popoverOpenMessages = stylelint.utils.ruleMessages(popoverOpenName, {
  rejected: 'WebViews before Chrome 114 drop a whole rule that names :popover-open, even in :is(). Give it a rule of its own, and the popover polyfill\'s .\\:popover-open class another.'
})

/**
 * Whether a selector lists :popover-open beside other selectors, at its top
 * level or in the arguments of a pseudo-class.
 * @param {string} selector
 */
function listsPopoverOpenWithOthers(selector) {
  /** @type {{ start: number, commas: boolean }[]} */
  const lists = [{ start: 0, commas: false }]
  const ranges = []
  let quote = ''
  for (let index = 0; index < selector.length; index++) {
    const character = selector[index]
    if (character === '\\') {
      index++
    } else if (quote) {
      if (character === quote) quote = ''
    } else if (character === '"' || character === "'") {
      quote = character
    } else if (character === '(') {
      lists.push({ start: index + 1, commas: false })
    } else if (character === ')' && lists.length > 1) {
      const list = lists.pop()
      if (list?.commas) ranges.push(selector.slice(list.start, index))
    } else if (character === ',') {
      lists[lists.length - 1].commas = true
    }
  }
  if (lists[0]?.commas) ranges.push(selector)
  return ranges.some(range => POPOVER_OPEN.test(range))
}

/** @type {import('stylelint').Rule} */
const popoverOpenRule = primary => (root, result) => {
  if (!stylelint.utils.validateOptions(result, popoverOpenName, { actual: primary, possible: [true] })) return
  root.walkRules(rule => {
    if (POPOVER_OPEN.test(rule.selector) && listsPopoverOpenWithOthers(rule.selector)) {
      stylelint.utils.report({ ruleName: popoverOpenName, result, node: rule, message: popoverOpenMessages.rejected, word: ':popover-open' })
    }
  })
}
popoverOpenRule.ruleName = popoverOpenName
popoverOpenRule.messages = popoverOpenMessages

const precedingFallbackName = 'opentubex/preceding-fallback'
const precedingFallbackMessages = stylelint.utils.ruleMessages(precedingFallbackName, {
  rejected: prop => `Older WebViews drop linear() (before Chrome 113), subgrid (117), cap units (118) and if() (137). Declare ${prop} before it with a value they support.`
})

/** @type {import('stylelint').Rule} */
const precedingFallbackRule = primary => (root, result) => {
  if (!stylelint.utils.validateOptions(result, precedingFallbackName, { actual: primary, possible: [true] })) return
  root.walkDecls(decl => {
    if (decl.prop.startsWith('--') || !NEEDS_PRECEDING_FALLBACK.test(decl.value)) return
    // Earlier values may need a fallback themselves, such as rcap after cap.
    for (let previous = decl.prev(); previous; previous = previous.prev()) {
      if (previous.type === 'decl' && previous.prop === decl.prop && !NEEDS_PRECEDING_FALLBACK.test(previous.value)) return
    }
    stylelint.utils.report({ ruleName: precedingFallbackName, result, node: decl, message: precedingFallbackMessages.rejected(decl.prop), word: decl.value })
  })
}
precedingFallbackRule.ruleName = precedingFallbackName
precedingFallbackRule.messages = precedingFallbackMessages

const linearEasingName = 'opentubex/linear-easing-fallback'
const linearEasingMessages = stylelint.utils.ruleMessages(linearEasingName, {
  rejected: prop => `WebViews before Chrome 113 drop every transition and animation that uses ${prop}. Declare it with a cubic-bezier() in @supports not (transition-timing-function: linear(0, 1)) after it, under the same selector.`
})

/** @type {import('stylelint').Rule} */
const linearEasingRule = primary => (root, result) => {
  if (!stylelint.utils.validateOptions(result, linearEasingName, { actual: primary, possible: [true] })) return
  const isFallbackBlock = node => node.type === 'atrule' && node.name === 'supports' && NO_LINEAR_EASING_QUERY.test(node.params)
  /** Easings that still need a fallback, by property and the rules around them */
  const missing = new Map()
  root.walkDecls(/^--/, decl => {
    const scope = [decl.prop]
    let isFallback = false
    for (let node = decl.parent; node && node.type !== 'root'; node = node.parent) {
      if (isFallbackBlock(node)) isFallback = true
      else scope.push(node.type === 'atrule' ? `@${node.name} ${node.params}` : node.selector)
    }
    const key = JSON.stringify(scope)
    if (LINEAR_EASING.test(decl.value)) missing.set(key, [...missing.get(key) ?? [], decl])
    // Only a later declaration overrides the easing
    else if (isFallback && !CSS_IF.test(decl.value)) missing.delete(key)
  })
  for (const decl of [...missing.values()].flat()) {
    stylelint.utils.report({ ruleName: linearEasingName, result, node: decl, message: linearEasingMessages.rejected(decl.prop), word: decl.prop })
  }
}
linearEasingRule.ruleName = linearEasingName
linearEasingRule.messages = linearEasingMessages

export default [
  stylelint.createPlugin(relativeColorName, relativeColorRule),
  stylelint.createPlugin(popoverOpenName, popoverOpenRule),
  stylelint.createPlugin(precedingFallbackName, precedingFallbackRule),
  stylelint.createPlugin(linearEasingName, linearEasingRule),
]
