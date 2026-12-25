import assert from 'node:assert/strict'
import test from 'node:test'

import { loadModule } from '../helpers/load-module.mjs'

test('labels audio tracks from proxied Invidious manifests with relative stream URLs', async () => {
  const { repairInvidiousManifest } = await loadModule('src/renderer/helpers/player/utils.js', {
    i18n: { global: { locale: { value: 'en-US' } } },
  })
  // Invidious proxies Invidious companion streams on its own origin
  const baseUrl = '/companion/videoplayback?id=abc&amp;itag=140&amp;xtags=acont%3Doriginal%3Alang%3Den'
  const adaptationSet = {
    tagName: 'AdaptationSet',
    attributes: { mimeType: 'audio/mp4', label: '128k' },
    children: [
      { tagName: 'Role', attributes: { value: 'main' }, children: [] },
      {
        tagName: 'Representation',
        attributes: {},
        children: [{ tagName: 'BaseURL', attributes: {}, children: [baseUrl] }]
      }
    ]
  }

  repairInvidiousManifest([{ tagName: 'Period', attributes: {}, children: [adaptationSet] }])

  assert.equal(adaptationSet.attributes.lang, 'en')
  assert.equal(adaptationSet.attributes.label, 'English original')
  assert.equal(adaptationSet.children.find(child => child.tagName === 'Role').attributes.value, 'main')
})
