import assert from 'node:assert/strict'
import test from 'node:test'

import { getTransferableSettings } from '../../src/nonTransferableSettings.js'
import { createDefaultSettings } from '../../src/settingsDefaults.js'
import { SETTING_TRAITS } from '../../src/settingTraits.js'

const DEFAULTS = createDefaultSettings({ supportsLocalApi: true, isElectron: true })

test('secrets are not exported', () => {
  assert.deepEqual(getTransferableSettings({ syncServerToken: 'token', uiScale: 110 }), { uiScale: 110 })
})

// A misspelled ID would export, sync or keep per profile the setting it means.
test('setting traits name settings', () => {
  for (const [settingId, traits] of Object.entries(SETTING_TRAITS)) {
    // Bookkeeping, former settings and custom state have no default.
    if (traits.transferable === false && !traits.secret) continue
    assert.ok(Object.hasOwn(DEFAULTS, settingId), settingId)
    if (traits.requires) assert.ok(Object.hasOwn(DEFAULTS, traits.requires), traits.requires)
  }
})
