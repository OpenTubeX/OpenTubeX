import assert from 'node:assert/strict'
import test from 'node:test'

import { buildCaptionList } from '../../src/renderer/helpers/player/captionTracks.js'
import { getPreferredCaption } from '../../src/captionLanguages.js'

const english = { language: 'en', label: 'English' }
const translation = language => ({ language, label: `English >> ${language}`, originalLanguage: 'en', isAutotranslated: true })
const translations = ['de', 'fr', 'iw', 'zh-Hans'].map(translation)

test('a video without caption tracks gets no translations', () => {
  assert.deepEqual(buildCaptionList({ tracks: [], translations, rememberedLocale: 'fr', preferredLocale: 'de' }), [])
})

test('the remembered translation is added even when a track is in the preferred locale, and selected only in its language', () => {
  const german = { language: 'de', label: 'Deutsch' }
  const captions = buildCaptionList({ tracks: [english, german], translations, rememberedLocale: 'fr', preferredLocale: 'de' })
  assert.deepEqual(captions, [english, german, { ...translation('fr'), isPreferredTranslation: true }])
  assert.equal(getPreferredCaption(captions, 'de', true), german)

  // The same language under another code
  const norwegian = { language: 'no', label: 'Norsk' }
  const remembered = buildCaptionList({ tracks: [english, norwegian], translations: [translation('no')], rememberedLocale: 'no', preferredLocale: 'nb-NO' })
  assert.deepEqual(remembered, [english, norwegian, { ...translation('no'), isPreferredTranslation: true }])
  assert.equal(getPreferredCaption(remembered, 'nb-NO', true), remembered[2])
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

test('an original track in the preferred locale, or its older code, needs no translation and is selected', () => {
  assert.deepEqual(buildCaptionList({ tracks: [english], translations, rememberedLocale: '', preferredLocale: 'en-US' }), [english])
  for (const [preferredLocale, language] of [['he', 'iw'], ['nb-NO', 'no']]) {
    const original = { language, label: 'Original' }
    const captions = buildCaptionList({ tracks: [english, original], translations: [translation(preferredLocale)], rememberedLocale: '', preferredLocale })
    assert.deepEqual(captions, [english, original])
    assert.equal(getPreferredCaption(captions, preferredLocale, true), original)
  }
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

test('a translation into the exact preferred locale wins over one into its bare language', () => {
  const portuguese = [translation('pt'), translation('pt-PT')]
  for (const translate of [undefined, translation]) {
    assert.deepEqual(
      buildCaptionList({ tracks: [english], translations: portuguese, rememberedLocale: '', preferredLocale: 'pt-PT', translate }),
      [english, translation('pt-PT')]
    )
  }
})
