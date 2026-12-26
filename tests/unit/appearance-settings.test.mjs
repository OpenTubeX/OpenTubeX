import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  resolveBaseTheme,
  resolveSystemTheme,
} from '../../src/appearanceSettings.js'

test('invalid appearance choices fall back to their defaults', () => {
  assert.equal(resolveBaseTheme('missing', 'system'), 'system')
  assert.equal(resolveBaseTheme('system', 'light', [], false), 'light')
  assert.equal(resolveBaseTheme('missing', 'dark', [], false), 'dark')
  assert.equal(resolveSystemTheme('solarizedDark', 'light'), 'openTubeXLight')
  assert.equal(resolveSystemTheme('missing', 'dark'), 'openTubeXDark')
})

test('built-in and available custom appearance choices are retained', () => {
  assert.equal(resolveBaseTheme('solarizedDark', 'system'), 'solarizedDark')
  assert.equal(resolveBaseTheme('custom:paper', 'system', [{ id: 'paper' }]), 'custom:paper')
  assert.equal(resolveSystemTheme('tokyoNightDay', 'light'), 'tokyoNightDay')
})
