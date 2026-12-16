import assert from 'node:assert/strict'
import test from 'node:test'
import { getCaptionTranslationSource, getPreferredCaption, isDubbedCaptionLanguage } from '../../src/captionLanguages.js'
import { getOriginalAudioLanguage, mapDownloadSubtitleLanguages, mapPlaybackCaptions, matchSubtitleLanguages, matchSubtitleTracks, subtitleLanguagesSelector } from '../../src/ytDlpMetadata.js'

// YouTube lists an auto-generated track for every AI-dubbed audio track
const dubbedVideoTracks = ['bn', 'nl', 'en', 'fr', 'de'].map(language => ({
  vss_id: `a.${language}`,
  kind: 'asr',
  language_code: language,
  is_translatable: true
}))

test('caption translations use the track in the original audio language', () => {
  assert.equal(getCaptionTranslationSource(dubbedVideoTracks, 'en-US').language_code, 'en')

  const manualEnglish = { vss_id: '.en', language_code: 'en', is_translatable: true }
  assert.equal(getCaptionTranslationSource([...dubbedVideoTracks, manualEnglish], 'en-US'), manualEnglish)
  const dubsOnly = dubbedVideoTracks.filter(track => track.language_code !== 'en')
  assert.equal(getCaptionTranslationSource([...dubsOnly, manualEnglish], 'en-US'), manualEnglish)

  // Without dubs the original audio language is unknown
  assert.equal(getCaptionTranslationSource(dubbedVideoTracks, null).language_code, 'bn')

  // The original audio can name its language with another code than the captions
  const hebrew = { vss_id: 'a.iw', kind: 'asr', language_code: 'iw', is_translatable: true }
  assert.equal(getCaptionTranslationSource([...dubbedVideoTracks, hebrew], 'he'), hebrew)
  assert.equal(isDubbedCaptionLanguage('iw', 'he', ['en', 'iw']), false)
})

test('default captions skip transcripts of dubbed audio', () => {
  const captions = [
    { language: 'de', label: 'German (auto-generated)', isDubbed: true },
    { language: 'de', label: 'German (translated from English)', isAutotranslated: true },
    { language: 'en', label: 'English (auto-generated)' }
  ]

  assert.equal(getPreferredCaption(captions, 'de', true), captions[1])
  assert.equal(getPreferredCaption(captions, 'de', false), captions[2])

  // Without a match, the original language wins over the first track in sort order
  const withArabic = [{ language: 'ar', label: 'Arabic' }, ...captions.slice(0, 2), { ...captions[2], isOriginalLanguage: true }]
  assert.equal(getPreferredCaption(withArabic, 'de', false), withArabic[3])
})

test('default captions prefer the auto-translation remembered from the player', () => {
  const captions = [
    { language: 'es', label: 'Spanish' },
    { language: 'ko', label: 'Korean (auto-generated)', isOriginalLanguage: true },
    { language: 'es', label: 'Spanish (translated from Korean)', isAutotranslated: true, isPreferredTranslation: true }
  ]

  // Also with caption translations turned off, as the user picked it in the player themselves
  assert.equal(getPreferredCaption(captions, 'es', true), captions[2])
  assert.equal(getPreferredCaption(captions, 'es', false), captions[2])
})

test('default captions prefer original captions in the preferred language over a remembered translation into another language', () => {
  const captions = [
    { language: 'de', label: 'German (auto-generated)', isOriginalLanguage: true },
    { language: 'en', label: 'English (translated from German (auto-generated))', isAutotranslated: true, isPreferredTranslation: true }
  ]

  assert.equal(getPreferredCaption(captions, 'de', false), captions[0])
  assert.equal(getPreferredCaption(captions, 'de', true), captions[0])

  // Without captions in the preferred language, the remembered translation still wins
  assert.equal(getPreferredCaption(captions, 'fr', false), captions[1])
})

test('yt-dlp captions flag dubbed transcripts and translate from the original language', () => {
  const timedText = (lang, tlang) =>
    `https://www.youtube.com/api/timedtext?v=aaaaaaaaaaa&kind=asr&lang=${lang}${tlang ? `&tlang=${tlang}` : ''}&fmt=vtt`
  const requested = {
    'bn-orig': { ext: 'vtt', url: timedText('bn'), name: 'Bangla (Original)' },
    'en-orig': { ext: 'vtt', url: timedText('en'), name: 'English (Original)' },
    'de-orig': { ext: 'vtt', url: timedText('de'), name: 'German (Original)' },
    de: { ext: 'vtt', url: timedText('bn', 'de'), name: 'German' }
  }

  const { captions, captionTranslations } = mapPlaybackCaptions(requested, null, false, 'en-US')
  assert.deepEqual(captions.map(caption => [caption.language, !!caption.isDubbed]), [['bn', true], ['en', false], ['de', true]])
  assert.deepEqual(captions.filter(caption => caption.isOriginalLanguage).map(caption => caption.language), ['en'])
  assert.equal(captionTranslations[0].originalLanguage, 'en')
  assert.equal(new URL(captionTranslations[0].url).searchParams.get('lang'), 'en')
  assert.equal(new URL(captionTranslations[0].url).searchParams.get('tlang'), 'de')

  // Authored original captions still identify the auto-generated tracks as dubs
  const authored = mapPlaybackCaptions({
    en: { ext: 'vtt', url: 'https://www.youtube.com/api/timedtext?v=aaaaaaaaaaa&lang=en&fmt=vtt', name: 'English' },
    'de-orig': requested['de-orig']
  }, null, false, 'en-US')
  assert.equal(authored.captions.find(caption => caption.language === 'de').isDubbed, true)

  // A mismatching language without original language captions is not evidence of dubs
  const single = mapPlaybackCaptions({ de: requested['de-orig'] }, null, false, 'en')
  assert.equal(single.captions[0].isDubbed, false)

  // The original audio can name its language with another code than the captions
  const hebrew = mapPlaybackCaptions({
    'iw-orig': { ext: 'vtt', url: timedText('iw'), name: 'Hebrew (Original)' },
    'de-orig': requested['de-orig'],
    fr: { ext: 'vtt', url: timedText('de', 'fr'), name: 'French' }
  }, null, false, 'he')
  assert.deepEqual(hebrew.captions.map(caption => [caption.language, !!caption.isDubbed, !!caption.isOriginalLanguage]), [['iw', false, true], ['de', true, false]])
  assert.equal(hebrew.captionTranslations[0].originalLanguage, 'iw')
})

test('yt-dlp formats reveal the original audio language of dubbed videos', () => {
  const audio = (xtags, language) => ({ url: `https://example.googlevideo.com/videoplayback?xtags=${encodeURIComponent(xtags)}`, language })
  assert.equal(getOriginalAudioLanguage([
    { url: 'https://i.ytimg.com/sb/storyboard.jpg' },
    audio('acont=dubbed-auto:lang=de-DE', 'de-DE'),
    audio('acont=original:lang=en-US', 'en-US')
  ]), 'en-US')
  // Videos with a single audio track have no audio track details
  assert.equal(getOriginalAudioLanguage([{ url: 'https://example.googlevideo.com/videoplayback', language: 'en' }]), null)
  assert.equal(getOriginalAudioLanguage(null), null)
})

test('download subtitle languages list the tracks downloads can select, and selectors match them like yt-dlp', () => {
  const url = query => `https://www.youtube.com/api/timedtext?v=eeeeeeeeeee&${query}`
  // As yt-dlp lists them with `--sub-langs all`, before downloads skip the translated manual tracks
  const languages = mapDownloadSubtitleLanguages({
    en: { ext: 'vtt', name: 'English', url: url('lang=en') },
    'pt-BR': { ext: 'vtt', name: 'Portuguese (Brazil)', url: url('lang=pt-BR') },
    'en-en': { ext: 'vtt', name: 'English from English', url: url('lang=en') },
    'de-en': { ext: 'vtt', name: 'German from English', url: url('lang=en&tlang=de-en') },
    'en-orig': { ext: 'vtt', name: 'English (Original)', url: url('lang=en&kind=asr') },
    de: { ext: 'vtt', name: 'German', url: url('lang=en&kind=asr&tlang=de') },
    live_chat: { ext: 'json', url: 'https://www.youtube.com/watch?v=eeeeeeeeeee' }
  }, null, true)
  assert.deepEqual(languages, [
    { code: 'en', language: 'en', name: 'English', automatic: false, translation: false, aliases: [] },
    { code: 'pt-BR', language: 'pt-BR', name: 'Portuguese (Brazil)', automatic: false, translation: false, aliases: [] },
    { code: 'en-orig', language: 'en', name: 'English (Original)', automatic: true, translation: false, aliases: [] },
    { code: 'de', language: 'de', name: 'German', automatic: true, translation: true, aliases: [] }
  ])

  const codes = languages.map(language => language.code)
  assert.deepEqual(matchSubtitleLanguages('EN.*, de', codes), ['en', 'en-orig', 'de'])
  assert.deepEqual(matchSubtitleLanguages('all,-en.*', codes), ['pt-BR', 'de'])
  assert.deepEqual(matchSubtitleLanguages('', codes), [])
  assert.deepEqual(matchSubtitleLanguages('(', codes), [])
  const selector = subtitleLanguagesSelector(['pt-BR', 'zh.Hans'])
  assert.equal(selector, 'pt-BR,zh\\.Hans')
  assert.deepEqual(matchSubtitleLanguages(selector, ['pt-BR', 'zh.Hans', 'zhxHans']), ['pt-BR', 'zh.Hans'])

  // Without a manual track in its language, yt-dlp also lists the auto-generated one as `en`,
  // which saved selectors can name
  const automatic = mapDownloadSubtitleLanguages({
    en: { ext: 'vtt', name: 'English', url: url('lang=en&kind=asr') },
    'en-orig': { ext: 'vtt', name: 'English (Original)', url: url('lang=en&kind=asr') }
  }, null, true)
  assert.deepEqual(automatic, [{ code: 'en-orig', language: 'en', name: 'English (Original)', automatic: true, translation: false, aliases: ['en'] }])
  assert.deepEqual(matchSubtitleTracks('en', automatic), ['en-orig'])
  assert.deepEqual(matchSubtitleTracks('de', automatic), [])

  // Other sites only mark their manual tracks in `subtitles`
  assert.deepEqual(mapDownloadSubtitleLanguages({
    'en-x-autogen': { ext: 'vtt', url: 'https://example.com/en-auto.vtt' },
    en: { ext: 'vtt', name: 'English [CC]', url: 'https://example.com/en.vtt' }
  }, { en: [] }, false), [
    { code: 'en-x-autogen', language: null, name: null, automatic: true, translation: false, aliases: [] },
    { code: 'en', language: null, name: 'English [CC]', automatic: false, translation: false, aliases: [] }
  ])
})
