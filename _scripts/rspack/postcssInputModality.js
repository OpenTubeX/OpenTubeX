const FOCUS_VISIBLE = /:focus-visible(?![\w-])/g
const HOVER = /:hover(?![\w-])/g
// :where() adds no specificity, so the cascade stays as written. Text fields
// show their focus for any input, as Chromium does, since it marks where typing goes.
const KEYBOARD_NAVIGATION = ':where(:root:not(.hideOutlines) *, textarea, [contenteditable]:not([contenteditable=\'false\']), ' +
  'input:not([type=button], [type=checkbox], [type=color], [type=file], [type=hidden], [type=image], [type=radio], [type=range], [type=reset], [type=submit]))'
const POINTER_HOVER = ':where(:root:not(.touchInput) *)'

const PAINT_PROPERTY = /^(?:--.*|background(?:-color|-image)?|border(?:-(?:block|inline|top|right|bottom|left)(?:-(?:start|end))?)?-color|box-shadow|color|cursor|fill|filter|outline(?:-color|-offset)?|stroke|text-decoration(?:-.*)?|transition)$/

/**
 * Limits styles to the input that they are meant for, which App.vue tracks with
 * classes on the root element.
 *
 * `:focus-visible` styles, including those of third-party stylesheets such as
 * Shaka's tooltips, apply only during keyboard navigation (no `hideOutlines`)
 * and in text fields.
 * Chromium makes a clicked element match `:focus-visible` after any key press
 * without Ctrl, Alt or Meta, so a shortcut such as F1 would otherwise highlight
 * it as if Tab had reached it. Selectors that already check `hideOutlines` stay
 * as they are.
 *
 * `:hover` tints don't apply after touch input (`touchInput`), since a tapped
 * element stays hovered until the next tap elsewhere, which looks as if it had
 * kept the focus. Rules that also show, hide, move or resize something keep
 * their `:hover`, since a tap is the only way to trigger them on touch screens.
 * @type {import('postcss').PluginCreator<void>}
 */
const inputModality = () => ({
  postcssPlugin: 'opentubex-input-modality',
  Rule(rule) {
    const focusVisible = rule.selector.includes(':focus-visible')
    const hover = rule.selector.includes(':hover') &&
      rule.nodes.every(node => node.type !== 'decl' || PAINT_PROPERTY.test(node.prop))
    if (!focusVisible && !hover) return
    rule.selectors = rule.selectors.map((selector) => {
      if (focusVisible && !selector.includes('hideOutlines')) {
        selector = selector.replaceAll(FOCUS_VISIBLE, `:focus-visible${KEYBOARD_NAVIGATION}`)
      }
      return hover ? selector.replaceAll(HOVER, `:hover${POINTER_HOVER}`) : selector
    })
  }
})
inputModality.postcss = true

module.exports = inputModality
