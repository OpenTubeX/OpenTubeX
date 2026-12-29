import assert from 'node:assert/strict'
import test from 'node:test'
import postcss from 'postcss'

import inputModality from '../../_scripts/rspack/postcssInputModality.js'

const KEYBOARD = ':focus-visible:where(:root:not(.hideOutlines) *, textarea, [contenteditable]:not([contenteditable=\'false\']), ' +
  'input:not([type=button], [type=checkbox], [type=color], [type=file], [type=hidden], [type=image], [type=radio], [type=range], [type=reset], [type=submit]))'
const POINTER = ':hover:where(:root:not(.touchInput) *)'

async function transform(css) {
  return (await postcss([inputModality]).process(css, { from: undefined })).css
}

test('limits every :focus-visible in a selector list to keyboard navigation', async () => {
  assert.equal(
    await transform('.a:focus-visible::before, .b:is(:hover, :focus-visible), .c:not(:focus-visible), .d:has(input:focus-visible) { opacity: 1 }'),
    `.a${KEYBOARD}::before, .b:is(:hover, ${KEYBOARD}), .c:not(${KEYBOARD}), .d:has(input${KEYBOARD}) { opacity: 1 }`
  )
})

test('leaves selectors that already check for keyboard navigation alone', async () => {
  const guarded = ':root:not(.hideOutlines) .a:focus-visible, :where(:root:not(.hideOutlines)) :focus-visible { opacity: 1 }'
  assert.equal(await transform(guarded), guarded)
  assert.equal(await transform('.a:focus, .b:focus-within {}'), '.a:focus, .b:focus-within {}')
})

test('limits hover tints to pointers that hover, and keeps hover that shows or resizes something', async () => {
  assert.equal(
    await transform('.a:is(:hover, :focus-visible), .b:hover .c { background-color: red; --fill: blue; border-inline-color: red }'),
    `.a:is(${POINTER}, ${KEYBOARD}), .b${POINTER} .c { background-color: red; --fill: blue; border-inline-color: red }`
  )
  const reveal = '.menu:hover > .submenu { color: red; visibility: visible }'
  assert.equal(await transform(reveal), reveal)
})
