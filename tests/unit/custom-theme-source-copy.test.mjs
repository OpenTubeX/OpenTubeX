import assert from 'node:assert/strict'
import test from 'node:test'

import { CUSTOM_THEME_EDITABLE_COLORS, DEFAULT_CUSTOM_THEME, normalizeCustomTheme } from '../../src/customTheme.js'
import { mountComponent } from '../helpers/mount-component.mjs'

test('copying theme sources updates editable colors and preserves unused stored colors through serialization', async () => {
  const draft = structuredClone(DEFAULT_CUSTOM_THEME)
  draft.id = 'source-copy-test'
  const editableKeys = new Set(CUSTOM_THEME_EDITABLE_COLORS.map(([key]) => key))
  const legacyKeys = Object.keys(draft.colors).filter(key => !editableKeys.has(key))
  for (const key of legacyKeys) draft.colors[key] = '#123456'
  const sourceColors = Object.fromEntries(Object.keys(draft.colors).map(key => [key, '#abcdef']))
  const { bindings } = await mountComponent('src/renderer/components/CustomThemeEditor/CustomThemeEditor.vue', {
    stand: {
      draft,
      previewTheme() {},
      readThemeSourceColors: () => sourceColors,
      getThemeClassification: () => 'dark',
      store: { getters: {}, commit() {} },
    },
  })
  bindings.copyThemeSources()
  const saved = normalizeCustomTheme(JSON.parse(JSON.stringify(draft)))
  for (const key of legacyKeys) assert.equal(saved.colors[key], '#123456', key)
  for (const key of editableKeys) assert.equal(saved.colors[key], '#abcdef', key)
})
