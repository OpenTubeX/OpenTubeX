// Rejects the :has() shapes that make Chromium restyle large parts of the app
// on unrelated changes. Most :has() arguments with a pseudo-class, such as
// `:has(.title:focus-visible)`, already make Chromium check every :has() anchor
// above each inserted or removed element again. That alone restyles just the
// anchor, but these shapes turn it into a restyle of many elements:
//
// - A universal subject behind a :has(), such as `.a:has(.b) > *` or
//   `.a:has(.b) :deep(*)`, restyles the anchor's whole subtree on each check.
// - A :has() on :root, html, body, .app or .routerView is checked again on each
//   insertion or removal anywhere in the page. Ahead of the subject, such as in
//   `.app:has(.b) .c`, it restyles every match of the subject in the page each
//   time.
// - An argument that matches inline styles, such as `:has([style*='left'])`,
//   makes Chromium check every :has() again on each style change, like each
//   frame of a drag or a script-driven animation.
//
// Name the styled element, or set a class from the component or useRootClass().
import stylelint from 'stylelint'

const ruleName = 'opentubex/no-costly-has'

const messages = stylelint.utils.ruleMessages(ruleName, {
  universalSubject: selector =>
    `Unexpected universal subject behind :has() in "${selector}", which restyles the anchor's whole subtree whenever Chromium checks the :has() again; name the styled element or bind a class`,
  rootAnchor: selector =>
    `Unexpected :has() on the page root in "${selector}", which Chromium checks again on each insertion or removal in the page; set a class on the root instead (useRootClass)`,
  inlineStyle: selector =>
    `Unexpected inline style match inside :has() in "${selector}", which makes Chromium check every :has() again on each style change; bind a class instead`
})

const PAGE_ROOT_SIMPLE = /^(?::root|html|body|\.app|\.routerView)$/i
const HAS = /:has\(/i

/**
 * Splits at top-level occurrences of the characters in `separators`, outside
 * parentheses, brackets and strings.
 * @param {string} text
 * @param {string} separators
 * @returns {string[]}
 */
function splitTopLevel(text, separators) {
  const parts = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let index = 0; index < text.length; index++) {
    const character = text[index]
    if (quote) {
      if (character === '\\') index++
      else if (character === quote) quote = ''
    } else if (character === '"' || character === "'") quote = character
    else if (character === '\\') index++
    else if (character === '(' || character === '[') depth++
    else if (character === ')' || character === ']') depth--
    else if (depth === 0 && separators.includes(character)) {
      parts.push(text.slice(start, index))
      start = index + 1
    }
  }
  parts.push(text.slice(start))
  return parts
}

/**
 * Splits a complex selector into its compounds, dropping the combinators.
 * @param {string} selector
 * @returns {string[]}
 */
function compoundsOf(selector) {
  return splitTopLevel(selector.trim(), ' \t\n\r>+~').filter(part => part.trim() !== '')
}

/**
 * Splits a compound into its simple selectors, keeping functional
 * pseudo-classes whole: `.a:not(.b)::before` gives `.a`, `:not(.b)` and `::before`.
 * @param {string} compound
 * @returns {string[]}
 */
function simplesOf(compound) {
  return compound.match(/::?[\w-]+(?:\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))?|[.#]?(?:\\.|[\w-])+|\[[^\]]*\]|[*&%]/g) ?? []
}

/**
 * Whether the compound matches any element, ignoring pseudo-elements, such as
 * `*`, `:not(.a)` or `:first-child`.
 * @param {string} compound
 * @returns {boolean}
 */
function isUniversal(compound) {
  return simplesOf(compound).every(simple => {
    if (simple === '*' || simple.startsWith('::')) return true
    const pseudo = /^:([\w-]+)(\()?/.exec(simple)
    if (!pseudo) return false
    if (!pseudo[2]) return true
    const name = pseudo[1].toLowerCase()
    // :is() and :where() match any element only if one of their arguments does.
    if (name === 'is' || name === 'where') {
      return splitTopLevel(simple.slice(name.length + 2, -1), ',').some(argument => {
        const compounds = compoundsOf(argument)
        return compounds.length === 0 || isUniversal(compounds.at(-1))
      })
    }
    return name !== 'has'
  })
}

/**
 * Whether the compound can match the page root, also through :is() or
 * :where(), such as `.app`, `:root:not(.a)` or `:where(.app, .b)`.
 * @param {string} compound
 * @returns {boolean}
 */
function isPageRoot(compound) {
  return simplesOf(compound).some(simple => {
    if (PAGE_ROOT_SIMPLE.test(simple)) return true
    const wrapper = /^:(is|where)\(/i.exec(simple)
    if (!wrapper) return false
    return splitTopLevel(simple.slice(wrapper[0].length, -1), ',').some(argument => {
      const compounds = compoundsOf(argument)
      return compounds.length > 0 && isPageRoot(compounds.at(-1))
    })
  })
}

/**
 * Inlines Vue's :deep(), :global() and :slotted() wrappers so the compounds
 * inside them count as the selector's own.
 * @param {string} selector
 * @returns {string}
 */
function unwrapVue(selector) {
  let previous
  let current = selector
  do {
    previous = current
    current = current.replace(/:(?:deep|global|slotted)\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/gi, ' $1')
  } while (current !== previous)
  return current
}

/**
 * Returns the argument of each :has() in the selector, including nested ones.
 * @param {string} selector
 * @returns {string[]}
 */
function hasArguments(selector) {
  const found = []
  for (const match of selector.matchAll(/:has\(/gi)) {
    let depth = 1
    let index = match.index + match[0].length
    const start = index
    for (; index < selector.length && depth > 0; index++) {
      if (selector[index] === '(') depth++
      else if (selector[index] === ')') depth--
    }
    found.push(selector.slice(start, index - 1))
  }
  return found
}

/**
 * Replaces SCSS and CSS nesting with the full selectors of a rule.
 * @param {import('postcss').Rule} rule
 * @returns {string[]}
 */
function resolvedSelectors(rule) {
  const own = splitTopLevel(rule.selector, ',').map(selector => selector.trim())
  let parent = rule.parent
  while (parent && parent.type !== 'rule' && parent.type !== 'root') parent = parent.parent
  if (!parent || parent.type !== 'rule') return own
  const parents = resolvedSelectors(/** @type {import('postcss').Rule} */ (parent))
  return parents.flatMap(outer => own.map(inner => inner.includes('&') ? inner.replaceAll('&', outer) : `${outer} ${inner}`))
}

/** @type {import('stylelint').Rule} */
const rule = primary => (root, result) => {
  const valid = stylelint.utils.validateOptions(result, ruleName, { actual: primary, possible: [true] })
  if (!valid) return

  root.walkRules(node => {
    // Keyframe selectors like `from` and `50%` aren't element selectors.
    if (node.parent?.type === 'atrule' && /keyframes$/i.test(/** @type {import('postcss').AtRule} */ (node.parent).name)) return

    const reported = new Set()
    /**
     * @param {'universalSubject' | 'rootAnchor' | 'inlineStyle'} kind
     * @param {string} selector
     */
    const report = (kind, selector) => {
      if (reported.has(kind)) return
      reported.add(kind)
      stylelint.utils.report({ ruleName, result, node, message: messages[kind](selector), word: node.selector })
    }

    for (const selector of splitTopLevel(node.selector, ',').map(part => part.trim())) {
      if (hasArguments(selector).some(argument => /\[\s*style\b/i.test(argument))) report('inlineStyle', selector)
    }

    // A nested rule's subject can sit behind its parent's :has().
    for (const selector of resolvedSelectors(node)) {
      const compounds = compoundsOf(unwrapVue(selector))
      if (compounds.some(compound => HAS.test(compound) && isPageRoot(compound))) {
        report('rootAnchor', selector)
      }
      if (compounds.slice(0, -1).some(compound => HAS.test(compound)) && isUniversal(compounds.at(-1))) {
        report('universalSubject', selector)
      }
    }
  })
}

rule.ruleName = ruleName
rule.messages = messages

export default stylelint.createPlugin(ruleName, rule)
