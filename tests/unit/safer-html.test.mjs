import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

// Builds without the native Sanitizer API fall back to DOMPurify.
globalThis.window = {}
const configs = []
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'dompurify') {
      return { shortCircuit: true, url: 'data:text/javascript,export default { sanitize: (html, config) => { globalThis.purifyConfigs.push(config); return html } }' }
    }
    if (specifier.endsWith('/htmlImagePlaceholder')) {
      return { shortCircuit: true, url: 'data:text/javascript,export function addHtmlImagePlaceholders() {} export function cleanupHtmlImagePlaceholders() {}' }
    }
    return nextResolve(specifier, context)
  }
})
globalThis.purifyConfigs = configs
const { vSaferHtml } = await import('../../src/renderer/directives/vSaferHtml.js')
hooks.deregister()

function styled(tagName, style) {
  const element = { tagName, style: { ...style }, removeAttribute: name => { if (name === 'style') element.style = {} } }
  return element
}

function render(styledElements, modifiers = {}) {
  const element = { querySelectorAll: selector => selector === '[style]' ? styledElements : [] }
  vSaferHtml.mounted(element, { value: '<p>html</p>', oldValue: null, modifiers })
  return configs.at(-1)
}

test('the lenient fallback only keeps the release note markup the native sanitizer allows', () => {
  const config = render([], { lenient: true })
  assert.ok(config.ALLOWED_TAGS.includes('details') && config.ALLOWED_TAGS.includes('a'))
  for (const tag of ['form', 'input', 'button', 'textarea', 'style']) assert.ok(!config.ALLOWED_TAGS.includes(tag), tag)
  for (const attribute of ['style', 'action', 'formaction', 'class']) assert.ok(!config.ALLOWED_ATTR.includes(attribute), attribute)
})

test('remote styles cannot position content, only the emoji alignment remains', () => {
  const overlay = styled('IMG', { position: 'fixed', inset: '0', zIndex: '9999' })
  const link = styled('A', { position: 'fixed', inset: '0', verticalAlign: 'middle' })
  const emoji = styled('IMG', { verticalAlign: 'middle', position: 'absolute' })
  render([overlay, link, emoji])
  assert.deepEqual(overlay.style, {})
  assert.deepEqual(link.style, {})
  assert.deepEqual(emoji.style, { verticalAlign: 'middle' })
})

test('only text without markup or entities skips the sanitizer, and stays text', () => {
  const element = { querySelectorAll: () => [], textContent: '' }
  const sanitized = configs.length
  vSaferHtml.mounted(element, { value: 'A plain title', oldValue: null, modifiers: {} })
  assert.equal(element.textContent, 'A plain title')
  assert.equal(configs.length, sanitized)
  for (const value of ['Tom &amp; Jerry', '<img src=x onerror=alert(1)>', 'a < b']) {
    vSaferHtml.mounted({ querySelectorAll: () => [] }, { value, oldValue: null, modifiers: {} })
  }
  assert.equal(configs.length, sanitized + 3)
})
