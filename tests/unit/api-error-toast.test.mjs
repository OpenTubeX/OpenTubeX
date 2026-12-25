import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'

test('concurrent API failures across features produce one toast during its visible lifetime', async () => {
  const toasts = []
  let now = 0
  const { showApiErrorToast: show } = await loadModule('src/renderer/helpers/utils.js', {
    Date: { now: () => now },
    i18n: { global: { t: key => key } },
    showToast: toast => toasts.push(toast),
  })
  for (let i = 0; i < 50; i++) show('API Error', new Error(`channel ${i}`))
  assert.equal(toasts.length, 1)
  now = 10000
  show('API Error', new Error('another operation failed'))
  assert.equal(toasts.length, 2)
})
