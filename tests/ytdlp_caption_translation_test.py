from pathlib import Path
import tempfile
import types
import unittest
import unittest.mock
import urllib.parse

import yt_dlp
from yt_dlp import YoutubeDL


ROOT = Path(__file__).resolve().parents[1]
helper = ROOT / 'src/ytDlpPlugins/opentubex_caption_translation.py'
translation = types.ModuleType('opentubex_caption_translation')
exec(compile(helper.read_text(encoding='utf-8'), str(helper), 'exec'), translation.__dict__)

URL = 'https://www.youtube.com/api/timedtext?v=eeeeeeeeeee&lang=en&tlang=de&fmt=srt&pot=test-token&kind=asr'
ORIGINAL_SRT = '\n'.join([
    '1', '00:00:00,000 --> 00:00:01,500', 'First line', 'continues here.', '',
    '2', '00:00:01,500 --> 00:00:03,000', '[♪♪♪]', '',
    '3', '00:00:03,000 --> 00:00:04,000', 'Fish & <chips>!', '',
])


def fake_translate(text, language):
    return '\n'.join(f'{language}:{line}' for line in text.split('\n'))


class CaptionTranslationTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)

    def post_processor(self, params=None, fetch=None, translate=fake_translate):
        ydl = YoutubeDL({'writeautomaticsub': True, 'skip_download': True, 'quiet': True,
                         'outtmpl': {'default': str(self.folder / '%(id)s.%(ext)s')}, **(params or {})})
        pp = translation.OpenTubeXCaptionTranslationPP(ydl)
        self.fetched = []
        self.translated = []
        self.warnings = []

        def fake_fetch(url, _subtitle, _info):
            self.fetched.append(urllib.parse.urlsplit(url))
            return (fetch or (lambda _url: ORIGINAL_SRT))(url)

        def fake_request(text, language, _video_id):
            self.translated.append(text)
            return translate(text, language)
        pp._fetch = fake_fetch
        pp._request_translation = fake_request
        pp.report_warning = self.warnings.append
        pp.to_screen = lambda _message: None
        ydl.add_post_processor(pp, when='video')
        return ydl, pp

    def info(self, subtitles, uploaded=None):
        return {'id': 'eeeeeeeeeee', 'title': 'Fixture', 'ext': 'mp4', 'url': 'https://media.invalid/video.mp4',
                'extractor': 'youtube', 'extractor_key': 'Youtube', 'webpage_url': 'https://www.youtube.com/watch?v=eeeeeeeeeee',
                'requested_subtitles': subtitles, 'subtitles': uploaded or {}}

    def test_writes_translations_of_the_original_track_before_yt_dlp_requests_them(self):
        ydl, _ = self.post_processor()
        ydl.process_info(self.info({
            'de': {'ext': 'srt', 'url': URL},
            'fr': {'ext': 'vtt', 'url': URL.replace('tlang=de', 'tlang=fr').replace('fmt=srt', 'fmt=vtt')},
        }))

        # Translations of the same track share one request for it, as SRT
        self.assertEqual(len(self.fetched), 1)
        query = urllib.parse.parse_qs(self.fetched[0].query)
        self.assertNotIn('tlang', query)
        self.assertEqual((query['fmt'], query['pot'], query['kind']), (['srt'], ['test-token'], ['asr']))
        # One request per batch of sentences; lines without words keep their text and are not sent
        self.assertEqual(self.translated[0], 'First line continues here.\nFish & <chips>!')
        self.assertEqual((self.folder / 'eeeeeeeeeee.de.srt').read_text(encoding='utf-8'), '\n'.join([
            '1', '00:00:00,000 --> 00:00:01,500', 'de:First line continues here.', '',
            '2', '00:00:01,500 --> 00:00:03,000', '[♪♪♪]', '',
            '3', '00:00:03,000 --> 00:00:04,000', 'de:Fish & <chips>!', '',
        ]))
        self.assertEqual((self.folder / 'eeeeeeeeeee.fr.vtt').read_text(encoding='utf-8'), '\n'.join([
            'WEBVTT', '',
            '00:00:00.000 --> 00:00:01.500', 'fr:First line continues here.', '',
            '00:00:01.500 --> 00:00:03.000', '[♪♪♪]', '',
            '00:00:03.000 --> 00:00:04.000', 'fr:Fish &amp; &lt;chips&gt;!', '',
        ]))

    def test_spreads_sentences_split_across_cues_over_them(self):
        srt = '\n'.join([
            '1', '00:00:00,000 --> 00:00:02,000', 'so we went to the', '',
            '2', '00:00:02,000 --> 00:00:04,000', 'zoo and saw', '',
            '3', '00:00:04,000 --> 00:00:06,000', 'the elephants there', '',
        ])
        requests = []

        def translate(text):
            requests.append(text)
            # Like YouTube's service, punctuates the fragments and joins them into one line
            return 'Also gingen wir in den Zoo und sahen dort die Elefanten.'
        result = translation.translate_subtitle(srt, 'srt', translate)
        self.assertEqual(requests, ['so we went to the zoo and saw the elephants there'])
        self.assertEqual([block.split('\n')[2] for block in result.strip().split('\n\n')],
                         ['Also gingen wir in', 'den Zoo und', 'sahen dort die Elefanten.'])
        # A translation too short to spread keeps the sentence's duration
        self.assertEqual(translation.translate_subtitle(srt, 'srt', lambda _text: 'Danke.'),
                         '1\n00:00:00,000 --> 00:00:06,000\nDanke.\n')
        # Scripts written without spaces are spread by character
        self.assertEqual([block.split('\n')[2] for block in translation.translate_subtitle(
            srt, 'srt', lambda _text: '所以我们去了动物园看到了那里的大象。').strip().split('\n\n')],
            ['所以我们去了动', '物园看到', '了那里的大象。'])

    def test_with_cookies_prefers_youtube_translation_and_falls_back_to_translating(self):
        def fetch(url):
            if 'tlang=it' in url:
                raise OSError('HTTP Error 429: Too Many Requests')
            # Only the SRT of automatic captions says when each line ends
            self.assertIn('fmt=srt', url)
            return '1\n00:00:00,000 --> 00:00:01,000\nÜbersetzung\n' if 'tlang' in url else ORIGINAL_SRT
        ydl, pp = self.post_processor({'cookiefile': str(self.folder / 'cookies.txt')}, fetch)
        subtitles = {'de': {'ext': 'vtt', 'url': URL.replace('fmt=srt', 'fmt=vtt')},
                     'it': {'ext': 'srt', 'url': URL.replace('tlang=de', 'tlang=it')}}
        pp.run(self.info(subtitles))
        self.assertEqual(subtitles['de']['data'], 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nÜbersetzung\n')
        self.assertIn('it:First line continues here.', subtitles['it']['data'])
        self.assertEqual(self.warnings, [])

    def test_leaves_subtitles_it_cannot_translate_to_yt_dlp(self):
        def fetch(_url):
            raise OSError('HTTP Error 429: Too Many Requests')
        _, pp = self.post_processor(fetch=fetch)
        subtitles = {'de': {'ext': 'srt', 'url': URL}, 'it': {'ext': 'srt', 'url': URL.replace('tlang=de', 'tlang=it')}}
        pp.run(self.info(subtitles))
        self.assertEqual([subtitle.get('data') for subtitle in subtitles.values()], [None, None])
        # The original track's failure is not requested again for each translation
        self.assertEqual(len(self.fetched), 1)
        self.assertEqual(len(self.warnings), 2)

    def test_leaves_subtitles_with_an_empty_translation_to_yt_dlp(self):
        _, pp = self.post_processor(translate=lambda text, _language: '' if 'Fish' in text else text)
        subtitles = {'de': {'ext': 'srt', 'url': URL}}
        with unittest.mock.patch.object(translation, 'MAX_BATCH_CHARACTERS', 1):
            pp.run(self.info(subtitles))
        self.assertIsNone(subtitles['de'].get('data'))
        self.assertEqual(len(self.warnings), 1)

    def test_stops_translating_when_the_download_stops(self):
        _, pp = self.post_processor()
        # Stopped while the original track downloads
        pp._stopped = lambda: len(self.fetched) > 0
        subtitles = {'de': {'ext': 'srt', 'url': URL}}
        with self.assertRaisesRegex(Exception, 'Download interrupted'):
            pp.run(self.info(subtitles))
        self.assertEqual(self.translated, [])
        self.assertIsNone(subtitles['de'].get('data'))

        # Stopped while YouTube's translation is requested with cookies
        def fetch(_url):
            if len(self.fetched) == 1:
                raise OSError('HTTP Error 429: Too Many Requests')
            return ORIGINAL_SRT
        _, pp = self.post_processor({'cookiefile': str(self.folder / 'cookies.txt')}, fetch=fetch)
        pp._stopped = lambda: len(self.fetched) > 0
        with self.assertRaisesRegex(Exception, 'Download interrupted'):
            pp.run(self.info({'de': {'ext': 'srt', 'url': URL}}))
        self.assertEqual(len(self.fetched), 1)

    def test_retries_without_the_symbols_the_service_rejects(self):
        def translate(text, language):
            if '♪' in text:
                raise ValueError('HTTP Error 400: Bad Request')
            return fake_translate(text, language)
        _, pp = self.post_processor(translate=translate)
        self.assertEqual(translation.translate_subtitle(
            '1\n00:00:00,000 --> 00:00:01,000\n♪ Hello 👋 world ♪\n', 'srt',
            lambda text: pp._translate(text, 'de', 'eeeeeeeeeee')), '1\n00:00:00,000 --> 00:00:01,000\nde: Hello world\n')

    def test_translates_the_uploaded_track_in_the_automatic_track_language(self):
        def uploaded_track(language, fmt):
            return {'ext': fmt, 'url': f'https://www.youtube.com/api/timedtext?v=eeeeeeeeeee&lang={language}&fmt={fmt}'}
        uploaded = {'live_chat': [{'ext': 'json', 'url': 'https://www.youtube.com/watch?v=eeeeeeeeeee'}],
                    'ja': [uploaded_track('ja', 'json3')],
                    'en-GB': [uploaded_track('en-GB', 'json3'), uploaded_track('en-GB', 'vtt')]}
        for params, expected in [({}, 'srt'), ({'cookiefile': str(self.folder / 'cookies.txt')}, 'vtt')]:
            with self.subTest(params=params):
                _, pp = self.post_processor(params)
                subtitles = {'de': {'ext': 'vtt', 'url': URL.replace('fmt=srt', 'fmt=vtt')}}
                pp.run(self.info(subtitles, uploaded))
                query = urllib.parse.parse_qs(self.fetched[0].query)
                self.assertEqual((query['lang'], query['fmt'], query.get('kind'), query.get('tlang')),
                                 (['en-GB'], [expected], None, ['de'] if params else None))
                self.assertIn('de:First line continues here.', subtitles['de']['data'])

    def test_reads_the_target_language_of_uploaded_track_translations(self):
        for tlang, expected in [('de', 'de'), ('de-en', 'de'), ('de-en-nAmEd-Track', 'de'), ('zh-Hans', 'zh-Hans'),
                                ('zh-Hans-en', 'zh-Hans')]:
            with self.subTest(tlang=tlang):
                self.assertEqual(translation.translation_language(URL.replace('tlang=de', f'tlang={tlang}')), expected)

    def test_automatic_captions_end_with_the_speech_instead_of_the_next_line(self):
        srv3 = '''<?xml version="1.0" encoding="utf-8" ?><timedtext format="3">
<head><ws id="1" mh="2" ju="0" sd="3"/><wp id="1" ap="6" ah="20" av="100" rc="2" cc="40"/></head>
<body>
<w t="0" id="1" wp="1" ws="1"/>
<p t="1000" d="4000" w="1"><s ac="0">first</s><s t="500" ac="0"> &lt;line&gt;</s><s t="3000" ac="0"> end</s></p>
<p t="2000" d="0" w="1">hidden</p>
<p t="2990" w="1" a="1">
</p>
<p t="3000" d="3000" w="1"><s ac="0">second</s><s t="2500" ac="0"> line</s></p>
<p t="60000" d="2000" w="1">[Music]</p>
</body></timedtext>'''
        url = URL.replace('&tlang=de', '').replace('fmt=srt', 'fmt=vtt')
        # Translating on the device turns off only YouTube's translations
        for params in ({}, {'extractor_args': {'opentubex': {'caption_translation': ['off']}}}):
            with self.subTest(params=params):
                _, pp = self.post_processor(params, fetch=lambda _url: srv3)
                subtitles = {'en-orig': {'ext': 'vtt', 'url': url}}
                pp.run(self.info(subtitles))
                self.assertEqual([urllib.parse.parse_qs(request.query)['fmt'] for request in self.fetched], [['srv3']])
                self.assertEqual(subtitles['en-orig']['data'], '\n'.join([
                    'WEBVTT', '',
                    '00:00:01.000 --> 00:00:03.000', 'first<00:00:01.500><c> &lt;line&gt;</c>', '',
                    '00:00:03.000 --> 00:00:04.000', 'first &lt;line&gt;', 'second', '',
                    '00:00:04.000 --> 00:00:05.000', 'first &lt;line&gt; end', 'second', '',
                    '00:00:05.000 --> 00:00:06.000', 'second<00:00:05.500><c> line</c>', '',
                    '00:01:00.000 --> 00:01:02.000', '[Music]', '']))

        # yt-dlp downloads YouTube's WebVTT when that fails
        for text in ('<html>', '<timedtext><body><p t="1000" d="0">speech</p></body></timedtext>'):
            with self.subTest(text=text):
                _, pp = self.post_processor(fetch=lambda _url, text=text: text)
                subtitles = {'en-orig': {'ext': 'vtt', 'url': url}}
                pp.run(self.info(subtitles))
                self.assertNotIn('data', subtitles['en-orig'])
                self.assertEqual(len(self.warnings), 1)

    def test_ignores_other_sites_and_subtitles(self):
        _, pp = self.post_processor()
        subtitles = {'de': {'ext': 'srt', 'url': URL}}
        pp.run({**self.info(subtitles), 'extractor_key': 'Generic'})
        others = {'de': {'ext': 'json3', 'url': URL.replace('fmt=srt', 'fmt=json3')},
                  'en': {'ext': 'srt', 'url': URL.replace('&tlang=de', '')},
                  'fr': {'ext': 'srt', 'url': URL.replace('www.youtube.com', 'example.com')}}
        pp.run(self.info(others))
        # Android's playback lookups list every subtitle with `--simulate`
        _, simulating = self.post_processor({'simulate': True})
        simulating.run(self.info(subtitles))
        # Downloads while translating on the device, where Android adds the opt-out after any custom arguments
        options = yt_dlp.parse_options(['--extractor-args', 'opentubex:caption_translation=on',
                                        '--extractor-args', 'opentubex:caption_translation=off']).ydl_opts
        _, on_device = self.post_processor({'extractor_args': options['extractor_args']})
        on_device.run(self.info(subtitles))
        self.assertEqual(self.fetched, [])
        self.assertTrue(all('data' not in subtitle for subtitle in [*subtitles.values(), *others.values()]))

    def test_encodes_the_translation_request_like_youtubei_js(self):
        # encodeCommentActionParams(22, { text, target_language }) from youtubei.js
        self.assertEqual(translation.comment_translation_action('Hello there.\nGrüße 👋', 'de'),
                         'CBYaASAqASAQAroBASD6ASYaHQobChlIZWxsbyB0aGVyZS4KR3LDvMOfZSDwn5GLEgEgIgJkZQ==')


if __name__ == '__main__':
    unittest.main()
