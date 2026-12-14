import assert from 'node:assert/strict'
import test from 'node:test'

import { buildCaptionList } from '../../src/renderer/helpers/player/captionTracks.js'

const english = { language: 'en', label: 'English' }
const translation = language => ({ language, label: `English >> ${language}`, originalLanguage: 'en', isAutotranslated: true })
const translations = ['de', 'fr', 'iw', 'zh-Hans'].map(translation)

test('a video without caption tracks gets no translations', () => {
  assert.deepEqual(buildCaptionList({ tracks: [], translations, rememberedLocale: 'fr', preferredLocale: 'de' }), [])
})

test('the remembered translation is added even when a track is in the preferred locale', () => {
  const german = { language: 'de', label: 'Deutsch' }
  assert.deepEqual(
    buildCaptionList({ tracks: [english, german], translations, rememberedLocale: 'fr', preferredLocale: 'de' }),
    [english, german, { ...translation('fr'), isPreferredTranslation: true }]
  )
})

test('the remembered translation is skipped when the translated track is in its language', () => {
  const captions = buildCaptionList({
    tracks: [english],
    translations: [{ ...translation('en'), originalLanguage: 'en' }, ...translations],
    rememberedLocale: 'en',
    preferredLocale: 'de'
  })
  assert.deepEqual(captions, [english, translation('de')])
})

test('an original track in the preferred locale, or its older code, needs no translation', () => {
  assert.deepEqual(buildCaptionList({ tracks: [english], translations, rememberedLocale: '', preferredLocale: 'en-US' }), [english])
  const hebrew = { language: 'iw', label: 'Hebrew' }
  assert.deepEqual(buildCaptionList({ tracks: [hebrew], translations, rememberedLocale: '', preferredLocale: 'he' }), [hebrew])
})

test('a dubbed track does not count as one in the preferred locale', () => {
  const dubbed = { language: 'de', label: 'Deutsch (auto)', isDubbed: true }
  assert.deepEqual(
    buildCaptionList({ tracks: [english, dubbed], translations, rememberedLocale: '', preferredLocale: 'de' }),
    [english, dubbed, translation('de')]
  )
})

test('a listed translation in an older code wins over making an unlisted one', () => {
  const translate = () => assert.fail('should not translate')
  assert.deepEqual(
    buildCaptionList({ tracks: [english], translations, rememberedLocale: '', preferredLocale: 'he', translate }),
    [english, translation('iw')]
  )
})

test('an unlisted preferred locale is translated when the backend can, else its closest listed language is used', () => {
  assert.deepEqual(
    buildCaptionList({ tracks: [english], translations, rememberedLocale: '', preferredLocale: 'zh-CN', translate: translation }),
    [english, translation('zh-CN')]
  )
  assert.deepEqual(
    buildCaptionList({ tracks: [english], translations, rememberedLocale: '', preferredLocale: 'zh-CN' }),
    [english, translation('zh-Hans')]
  )
})
