// The renderer also runs in Android WebViews from MIN_CHROME_VERSION in
// _scripts/minimizers.js (Chrome 111). Lightning CSS lowers most newer CSS for
// them, but not these, which the WebViews drop without a fallback:
// - relative colors (Chrome 119), whose origin is usually a custom property
// - rules naming :popover-open (Chrome 114), even inside :is()
// - subgrid (Chrome 117) and cap units (Chrome 118)
import stylelint from 'stylelint'

const RELATIVE_COLOR = /\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(\s*from\s/gi
// The functions relativeColorPolyfill.js evaluates.
const POLYFILLED_FUNCTION = /^(?:rgba?|oklch)$/i
// The native pseudo-class, not the popover polyfill's escaped class.
const POPOVER_OPEN = /(?<!\\):popover-open\b/
const NEEDS_PRECEDING_FALLBACK = /(?<![\w-])subgrid(?![\w-])|\d(?:\.\d+)?r?cap(?![\w-])/i

/**
 * @param {import('postcss').Node} node
 * @param {RegExp} condition
 */
function isInsideSupports(node, condition) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === 'atrule' && parent.name === 'supports' && !/^\s*not\b/i.test(parent.params) && condition.test(parent.params)) {
      return true
    }
  }
  return false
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
  unpolyfilled: 'relativeColorPolyfill.js only resolves relative rgb() and oklch() colors. Use one of them, or put this one in @supports (color: rgb(from red r g b)) after a fallback.'
})

/** @type {import('stylelint').Rule} */
const relativeColorRule = primary => (root, result) => {
  if (!stylelint.utils.validateOptions(result, relativeColorName, { actual: primary, possible: [true] })) return
  const isThemes = /[\\/]src[\\/]renderer[\\/]themes\.css$/.test(root.source?.input.file ?? '')

  root.walkDecls(decl => {
    const functions = [...decl.value.matchAll(RELATIVE_COLOR)].map(match => match[1])
    if (functions.length === 0 || isInsideSupports(decl, /\bfrom\b/i)) return
    // Theme tokens, and the custom properties that elements name for the polyfill.
    if (decl.prop.startsWith('--') && (isThemes || closestRule(decl)?.selector.includes('[data-relative-colors]'))) {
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
  for (let index = 0; index < selector.length; index++) {
    const character = selector[index]
    if (character === '\\') {
      index++
    } else if (character === '(') {
      lists.push({ start: index + 1, commas: false })
    } else if (character === ')') {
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
  rejected: prop => `WebViews before Chrome 118 drop subgrid and cap units. Declare ${prop} before it with a value they support.`
})

/** @type {import('stylelint').Rule} */
const precedingFallbackRule = primary => (root, result) => {
  if (!stylelint.utils.validateOptions(result, precedingFallbackName, { actual: primary, possible: [true] })) return
  root.walkDecls(decl => {
    if (decl.prop.startsWith('--') || !NEEDS_PRECEDING_FALLBACK.test(decl.value)) return
    let previous = decl.prev()
    while (previous && !(previous.type === 'decl' && previous.prop === decl.prop)) previous = previous.prev()
    if (previous && !NEEDS_PRECEDING_FALLBACK.test(previous.value)) return
    stylelint.utils.report({ ruleName: precedingFallbackName, result, node: decl, message: precedingFallbackMessages.rejected(decl.prop), word: decl.value })
  })
}
precedingFallbackRule.ruleName = precedingFallbackName
precedingFallbackRule.messages = precedingFallbackMessages

export default [
  stylelint.createPlugin(relativeColorName, relativeColorRule),
  stylelint.createPlugin(popoverOpenName, popoverOpenRule),
  stylelint.createPlugin(precedingFallbackName, precedingFallbackRule),
]
