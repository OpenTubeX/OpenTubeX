import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import opentubex_ios_ytdlp as bridge


class FakeYoutubeDL(bridge.yt_dlp.YoutubeDL):
    last_options = None

    def __init__(self, options):
        super().__init__(options, auto_init=False)
        self.options = options
        FakeYoutubeDL.last_options = options

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def extract_info(self, _url, download=False):
        return {
            # As for livestreams
            'title': 'Fixture 2026-12-23 19:19',
            'fulltitle': 'Fixture',
            'formats': [
                {'format_id': '18', 'url': 'https://media.example/video',
                 'protocol': 'https', 'ext': 'mp4', 'fragments': [{'url': 'secret-fragment'}]},
                {'protocol': 'mhtml', 'fragments': [{'url': 'https://media.example/storyboard'}]},
            ],
        }

    def sanitize_info(self, info):
        return info

    def download(self, _urls):
        self.options['progress_hooks'][0]({
            'status': 'downloading', 'downloaded_bytes': 50, 'total_bytes': 100,
            'speed': 1000, 'eta': 1,
        })
        folder = Path(self.options['paths']['home'])
        folder.joinpath('Fixture [abc].mp4').write_bytes(b'media')
        folder.joinpath('obsolete.f133.mp4').write_bytes(b'old partial track')
        self.options['postprocessor_hooks'][0]({
            'status': 'finished', 'postprocessor': 'MoveFiles',
            'info_dict': {'filepath': str(folder / 'Fixture [abc].mp4')},
        })
        return 0


class RecordingYoutubeDL(FakeYoutubeDL):
    instance = None

    def download(self, urls):
        RecordingYoutubeDL.instance = self
        return super().download(urls)


class RateLimitedYoutubeDL(FakeYoutubeDL):
    def extract_info(self, _url, download=False):
        self.options['logger'].warning('[youtube] Unable to download API page: HTTP Error 429: Too Many Requests')
        raise bridge.yt_dlp.utils.DownloadError('ERROR: [youtube] Failed to extract any player response')


class WritingYoutubeDL(FakeYoutubeDL):
    info = None

    def download(self, _urls):
        path = Path(self.prepare_filename(WritingYoutubeDL.info))
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b'media')
        return 0


class ChatYoutubeDL(FakeYoutubeDL):
    """Saves the chat of a Twitch VOD, like the post-processors that the wrapper adds."""
    progress = None

    def download(self, _urls):
        folder = Path(self.options['paths']['home'])
        folder.joinpath('Stream [v1].mp4').write_bytes(b'media')
        folder.joinpath('Stream [v1].chat.json.gz').write_text('{}')
        processed = self.options['postprocessor_hooks'][0]
        processed({'status': 'processing', 'postprocessor': 'OpenTubeXTwitchChat', 'percent': 42.5, 'info_dict': {}})
        ChatYoutubeDL.progress = json.loads(folder.joinpath('progress.json').read_text())
        processed({'status': 'finished', 'postprocessor': 'MoveFiles', 'info_dict': {'filepath': str(folder / 'Stream [v1].mp4')}})
        ChatYoutubeDL.stages = [stage for stage, processors in self._pps.items()
                                for processor in processors if processor.pp_key() == 'OpenTubeXTwitchChat']
        return 0


class SelectingYoutubeDL(FakeYoutubeDL):
    selected = None

    def download(self, _urls):
        formats = [
            {'format_id': 'aac', 'ext': 'm4a', 'vcodec': 'none', 'acodec': 'mp4a.40.2', 'abr': 128},
            {'format_id': 'audio-opus', 'ext': 'webm', 'vcodec': 'none', 'acodec': 'opus', 'abr': 160},
            {'format_id': 'avc-720', 'ext': 'mp4', 'vcodec': 'avc1.64001f', 'acodec': 'none', 'height': 720},
            {'format_id': 'avc-1080', 'ext': 'mp4', 'vcodec': 'avc1.640028', 'acodec': 'none', 'height': 1080},
            {'format_id': 'vp9', 'ext': 'webm', 'vcodec': 'vp9', 'acodec': 'none', 'height': 2160},
        ]
        for entry in formats:
            entry['url'] = f"https://example.org/{entry['format_id']}"
        SelectingYoutubeDL.selected = self.process_ie_result({
            'id': 'fixture', 'title': 'Fixture', 'formats': formats,
        }, download=False)
        return 0


class PartYoutubeDL(FakeYoutubeDL):
    calls = []
    barrier = None
    progress = None

    def download(self, urls):
        PartYoutubeDL.calls.append((self.options.get('playlist_items'), self.options.get('autonumber_start'), urls))
        folder = Path(self.options['paths']['home'])
        if self.options.get('playlist_items') in (None, '1::2') and self.options.get('autonumber_start') == 1:
            self.options['postprocessor_hooks'][0]({'status': 'started', 'postprocessor': 'Merger', 'info_dict': {}})
            PartYoutubeDL.progress = json.loads((folder / 'progress.json').read_text())
        # Every part must be running before any of them finishes.
        PartYoutubeDL.barrier.wait(timeout=10)
        name = f"{self.options.get('playlist_items') or self.options.get('autonumber_start')}.mp4".replace(':', '_')
        folder.joinpath(name).write_bytes(b'media')
        self.options['postprocessor_hooks'][0]({
            'status': 'finished', 'postprocessor': 'MoveFiles', 'info_dict': {'filepath': str(folder / name)},
        })
        return 0


class RetriedYoutubeDL(FakeYoutubeDL):
    """Downloads the available videos of a playlist and fails for the others."""
    available = ()
    control = None

    def download(self, _urls):
        folder = Path(self.options['paths']['home'])
        for name in RetriedYoutubeDL.available:
            folder.joinpath(name).write_bytes(b'media')
            if RetriedYoutubeDL.control is not None:
                RetriedYoutubeDL.control.touch()
            self.options['postprocessor_hooks'][0]({
                'status': 'finished', 'postprocessor': 'MoveFiles', 'info_dict': {'filepath': str(folder / name)},
            })
        self.options['logger'].error('ERROR: Video unavailable')
        return 1


class ActivityYoutubeDL(FakeYoutubeDL):
    """Prints and reports like yt-dlp while it extracts, downloads and merges a video."""
    snapshots = []

    def download(self, _urls):
        logger = self.options['logger']
        progress_file = Path(self.options['paths']['home']) / 'progress.json'

        def snapshot():
            ActivityYoutubeDL.snapshots.append(json.loads(progress_file.read_text()))

        logger.debug('[youtube] Extracting URL: https://www.youtube.com/watch?v=abcdefghijk')
        snapshot()
        logger.warning('[youtube] abcdefghijk: HTTP Error 500. Retrying (1/3)...')
        logger.debug('[download]  50.0% of 10.00MiB at 1.00MiB/s ETA 00:05')
        logger.debug('__OPENTUBEX_DOWNLOAD__:downloading\t50.0%')
        for vcodec, acodec in (('avc1.640028', 'none'), ('none', 'mp4a.40.2')):
            self.options['progress_hooks'][0]({
                'status': 'downloading', 'downloaded_bytes': 50, 'total_bytes': 100, 'speed': 1000, 'eta': 1,
                'info_dict': {'vcodec': vcodec, 'acodec': acodec},
            })
            snapshot()
        self.options['postprocessor_hooks'][0]({'status': 'started', 'postprocessor': 'Merger', 'info_dict': {}})
        snapshot()
        logger.debug('\x1b[0;32m[Merger]\x1b[0m Merging formats into "Fixture.mp4"\r')
        logger.error('ERROR: Postprocessing: Conversion failed!')
        return 1


class IOSYtDlpPythonTest(unittest.TestCase):
    @patch.object(bridge.yt_dlp, 'YoutubeDL', PartYoutubeDL)
    def test_playlist_parts_download_at_the_same_time(self):
        urls = [f'https://www.youtube.com/watch?v={video_id}' for video_id in ('aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc')]
        cases = [
            ({'videoIds': ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc']},
             ['--no-playlist', '--parse-metadata', bridge._LOCAL_PLAYLIST_INDEX_METADATA, *urls],
             [(None, 1, urls[:1]), (None, 2, urls[1:])]),
            ({'playlistId': 'PL1234567890'}, ['https://www.youtube.com/playlist?list=PL1234567890'],
             [('1::2', 1, ['https://www.youtube.com/playlist?list=PL1234567890']),
              ('2::2', 1, ['https://www.youtube.com/playlist?list=PL1234567890'])]),
        ]
        for payload, args, expected in cases:
            PartYoutubeDL.calls = []
            PartYoutubeDL.barrier = threading.Barrier(2)
            with tempfile.TemporaryDirectory() as temp:
                stage = Path(temp) / 'stage'
                result = bridge._download({
                    'payload': {'mode': 'video', 'isPlaylist': True, **payload},
                    'args': ['--output', '%(autonumber)s.%(ext)s', *args], 'parts': 2,
                    'staging': str(stage), 'progressFile': str(stage / 'progress.json'),
                    'controlFile': str(stage / 'control'),
                })
                self.assertEqual(sorted(PartYoutubeDL.calls, key=str), sorted(expected, key=str))
                self.assertEqual(len(result['files']), 2)
                # The second part, which has no video yet, still needs the network
                self.assertEqual(PartYoutubeDL.progress['status'], 'processing')
                self.assertTrue(PartYoutubeDL.progress['usesNetwork'])
                progress = json.loads((stage / 'progress.json').read_text())
                self.assertEqual(progress['activeParts'], 0)
                self.assertFalse(progress['usesNetwork'])

    @patch.object(bridge.yt_dlp, 'YoutubeDL', RetriedYoutubeDL)
    def test_continued_playlist_keeps_videos_that_became_unavailable(self):
        url = 'https://www.youtube.com/playlist?list=PL1234567890'
        with tempfile.TemporaryDirectory() as temp:
            stage = Path(temp) / 'stage'

            def download(available, args):
                RetriedYoutubeDL.available = available
                return bridge._download({
                    'payload': {'mode': 'video', 'isPlaylist': True, 'playlistId': 'PL1234567890'}, 'args': [*args, url],
                    'staging': str(stage), 'progressFile': str(stage / 'progress.json'), 'controlFile': str(stage / 'control'),
                })

            def files(available, args):
                result = download(available, args)
                self.assertTrue(result['filesListed'])
                return result['files']

            self.assertEqual(files(['A.mp4'], []), ['A.mp4'])
            self.assertEqual(files(['B.mp4'], []), ['A.mp4', 'B.mp4'])
            self.assertEqual(files(['C.m4a'], ['--extract-audio']), ['C.m4a'])
            # Told to stop while it finished a video
            RetriedYoutubeDL.control = stage / 'control'
            self.addCleanup(setattr, RetriedYoutubeDL, 'control', None)
            with self.assertRaises(bridge.yt_dlp.utils.DownloadError):
                download(['D.m4a'], ['--extract-audio'])
            RetriedYoutubeDL.control.unlink()
            RetriedYoutubeDL.control = None
            self.assertEqual(files([], ['--extract-audio']), ['C.m4a', 'D.m4a'])
            # Files that another run would not know about are not worth waiting for
            (stage / 'saved-files.tmp').mkdir()
            self.assertFalse(download(['E.m4a'], ['--extract-audio'])['filesListed'])

    @patch.object(bridge.yt_dlp, 'YoutubeDL', SelectingYoutubeDL)
    def test_default_downloads_select_ios_playable_tracks(self):
        for mode, args, expected in [
            ('video', [], ['avc-1080', 'aac']),
            ('video', ['-S', 'res:720'], ['avc-720', 'aac']),
            ('audio', ['--extract-audio'], ['aac']),
        ]:
            with self.subTest(mode=mode, args=args), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                bridge._download({
                    'payload': {'mode': mode, 'videoId': 'abcdefghijk'},
                    'args': [*args, 'https://www.youtube.com/watch?v=abcdefghijk'],
                    'staging': str(root), 'progressFile': str(root / 'progress.json'),
                    'controlFile': str(root / 'control'),
                })
                selected = SelectingYoutubeDL.selected
                tracks = selected.get('requested_formats', [selected])
                self.assertEqual([track['format_id'] for track in tracks], expected)

    @patch.object(bridge.yt_dlp, 'YoutubeDL', SelectingYoutubeDL)
    def test_explicit_download_formats_and_codecs_are_preserved(self):
        for mode, args, expected in [
            ('video', ['--format=bv+ba'], ['vp9', 'audio-opus']),
            ('video', ['-S', 'vcodec:vp9'], ['vp9', 'audio-opus']),
            ('video', ['--merge-output-format', 'mkv'], ['vp9', 'audio-opus']),
            ('video', ['--remux-video', 'mkv'], ['vp9', 'audio-opus']),
            ('audio', ['--extract-audio', '-f', 'audio-opus'], ['audio-opus']),
            ('audio', ['--extract-audio', '--audio-format', 'opus'], ['audio-opus']),
            ('audio', ['--extract-audio', '-S', 'acodec:opus'], ['audio-opus']),
            ('custom', [], ['vp9', 'audio-opus']),
        ]:
            with self.subTest(mode=mode, args=args), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                bridge._download({
                    'payload': {'mode': mode, 'videoId': 'abcdefghijk'},
                    'args': [*args, 'https://www.youtube.com/watch?v=abcdefghijk'],
                    'staging': str(root), 'progressFile': str(root / 'progress.json'),
                    'controlFile': str(root / 'control'),
                })
                selected = SelectingYoutubeDL.selected
                tracks = selected.get('requested_formats', [selected])
                self.assertEqual([track['format_id'] for track in tracks], expected)

    def test_bundled_ytdlp_has_trusted_roots_without_system_ca(self):
        packages = Path(__file__).resolve().parents[1] / 'ios/App/python-packages'
        environment = os.environ.copy()
        environment.update({
            'PYTHONPATH': str(packages),
            'SSL_CERT_FILE': '/nonexistent/opentubex-ca.pem',
            'SSL_CERT_DIR': '/nonexistent/opentubex-ca-dir',
        })
        result = subprocess.run([sys.executable, '-S', '-c', '''
import ssl
from yt_dlp.networking._helper import ssl_load_certs
context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
ssl_load_certs(context)
print(context.cert_store_stats()['x509_ca'])
'''], env=environment, capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertGreater(int(result.stdout.strip()), 0, result.stderr)

    @patch.object(bridge.yt_dlp, 'YoutubeDL', FakeYoutubeDL)
    def test_extract_keeps_playback_fields_without_media_fragments(self):
        result = bridge._extract({'args': ['--format', 'best', '--write-subs',
                                          '--write-auto-subs', '--sub-langs', 'all',
                                          'https://example.org/video']})
        media = json.loads(result['stdout'])
        self.assertEqual(media['title'], 'Fixture')
        self.assertEqual(media['formats'][0]['format_id'], '18')
        self.assertNotIn('fragments', media['formats'][0])
        self.assertEqual(media['storyboard']['protocol'], 'mhtml')
        self.assertTrue(FakeYoutubeDL.last_options['writesubtitles'])
        self.assertTrue(FakeYoutubeDL.last_options['writeautomaticsub'])

    @patch.object(bridge.yt_dlp, 'YoutubeDL', RateLimitedYoutubeDL)
    def test_failed_extraction_reports_the_rate_limit_from_its_warnings(self):
        # The renderer retries with other clients only when it sees the 429
        with self.assertRaisesRegex(bridge.yt_dlp.utils.DownloadError, r'^HTTP Error 429: '):
            bridge._extract({'args': ['--ignore-no-formats-error', 'https://www.youtube.com/watch?v=abc']})

    @patch.object(bridge.yt_dlp, 'YoutubeDL', RecordingYoutubeDL)
    def test_downloads_translating_on_the_device_leave_out_caption_translation(self):
        # Its fallback sends the caption text to YouTube
        for translate in [True, False]:
            with self.subTest(translate=translate), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                bridge._download({
                    'payload': {'mode': 'video', 'videoId': 'abcdefghijk'},
                    'args': ['--write-auto-subs', 'https://www.youtube.com/watch?v=abcdefghijk'],
                    'staging': str(root), 'progressFile': str(root / 'progress.json'),
                    'controlFile': str(root / 'control'), 'translateCaptions': translate,
                })
                post_processors = RecordingYoutubeDL.instance._pps['video']
                self.assertEqual(any(isinstance(pp, bridge.OpenTubeXCaptionTranslationPP) for pp in post_processors),
                                 translate)

    @patch.object(bridge.yt_dlp, 'YoutubeDL', FakeYoutubeDL)
    def test_download_reports_progress_and_saved_file(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            request = {
                'payload': {'mode': 'video', 'videoId': 'abcdefghijk'},
                'args': ['--no-playlist', '--output', '%(title)s [%(id)s].%(ext)s',
                         '--merge-output-format', 'mkv', '-S', 'codec:av1,res:2160',
                         'https://www.youtube.com/watch?v=abcdefghijk'],
                'staging': str(root / 'stage'),
                'progressFile': str(root / 'stage' / 'progress.json'),
                'controlFile': str(root / 'stage' / 'control'),
            }
            result = bridge._download(request)
            self.assertEqual(result['files'], ['Fixture [abc].mp4'])
            self.assertEqual(FakeYoutubeDL.last_options['merge_output_format'], 'mkv')
            self.assertEqual(FakeYoutubeDL.last_options['format_sort'], ['codec:av1', 'res:2160'])
            progress = json.loads(Path(request['progressFile']).read_text())
            self.assertEqual(progress['status'], 'processing')

    @patch.object(bridge.yt_dlp, 'YoutubeDL', ChatYoutubeDL)
    def test_a_twitch_vod_returns_its_saved_chat(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            request = {
                'payload': {'mode': 'video', 'externalUrl': 'https://www.twitch.tv/videos/1'},
                'args': ['--extractor-args', 'opentubextwitchchat:images=twitch', '--output', '%(title)s [%(id)s].%(ext)s',
                         'https://www.twitch.tv/videos/1'],
                'staging': str(root / 'stage'), 'progressFile': str(root / 'stage' / 'progress.json'),
                'controlFile': str(root / 'stage' / 'control'),
            }
            result = bridge._download(request)
        self.assertEqual(result, {'files': ['Stream [v1].chat.json.gz', 'Stream [v1].mp4'], 'chatFile': 'Stream [v1].chat.json.gz'})
        self.assertEqual((ChatYoutubeDL.progress['step'], ChatYoutubeDL.progress['percent']), ('OpenTubeXTwitchChat', 42.5))
        self.assertTrue(ChatYoutubeDL.progress['usesNetwork'])
        self.assertEqual(ChatYoutubeDL.stages, ['before_dl', 'after_move'])

    @patch.object(bridge.yt_dlp, 'YoutubeDL', FakeYoutubeDL)
    def test_cancel_before_worker_starts_is_preserved(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            staging = root / 'stage'
            staging.mkdir()
            control = staging / 'control'
            control.touch()
            request = {
                'payload': {'mode': 'video', 'externalUrl': 'https://example.org/video'},
                'args': ['--no-playlist', 'https://example.org/video'],
                'staging': str(staging),
                'progressFile': str(staging / 'progress.json'),
                'controlFile': str(control),
            }
            with self.assertRaises(bridge.yt_dlp.utils.DownloadError):
                bridge._download(request)
            self.assertTrue(control.exists())


    @patch.object(bridge.yt_dlp, 'YoutubeDL', WritingYoutubeDL)
    def test_expanded_output_paths_stay_in_staging(self):
        for template, title in [('$HOME/%(id)s.%(ext)s', 'Fixture'), ('~/%(id)s.%(ext)s', 'Fixture'),
                                ('%(title)s/%(id)s.%(ext)s', '..')]:
            with self.subTest(template=template), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                WritingYoutubeDL.info = {'id': 'abc', 'title': title, 'ext': 'mp4'}
                request = {
                    'payload': {'mode': 'custom', 'videoId': 'abcdefghijk'},
                    'args': ['--output', template, 'https://www.youtube.com/watch?v=abcdefghijk'],
                    'staging': str(root / 'stage'),
                    'progressFile': str(root / 'stage' / 'progress.json'),
                    'controlFile': str(root / 'stage' / 'control'),
                }
                with patch.dict(os.environ, {'HOME': str(root)}), self.assertRaises(ValueError):
                    bridge._download(request)
                self.assertFalse(root.joinpath('abc.mp4').exists())

    @patch.object(bridge.yt_dlp, 'YoutubeDL', FakeYoutubeDL)
    def test_download_rejects_auxiliary_file_options(self):
        for args in [['--download-archive', 'archive.txt'], ['--cookies=cookies.txt'], ['--cache-dir', 'cache'],
                     ['--postprocessor-args', 'ffmpeg:-y /tmp/out'], ['--exec-befor', 'id'], ['-xo', 'out'],
                     # An unknown option may be a flag, so yt-dlp would read the next argument as an option.
                     ['--sleep-subtitles', '--exec', 'id'],
                     # yt-dlp's option parser exits for these instead of raising.
                     ['--help'], ['--version'],
                     # Metadata actions can set the fields that name output files.
                     ['--parse-metadata', 'title:(?P<filepath>.+)'], ['--parse-metadata=title:(?P<ext>.+)'],
                     # Other compatibility options can turn off the file extension safety checks.
                     ['--compat-options', 'allow-unsafe-ext'], ['--compat-options=no-keep-subs,allow-unsafe-ext'],
                     ['--compat-opt', 'no-keep-subs']]:
            with self.subTest(args=args), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                request = {
                    'payload': {'mode': 'custom', 'videoId': 'abcdefghijk'},
                    'args': [*args, 'https://www.youtube.com/watch?v=abcdefghijk'],
                    'staging': str(root / 'stage'),
                    'progressFile': str(root / 'stage' / 'progress.json'),
                    'controlFile': str(root / 'stage' / 'control'),
                }
                with self.assertRaisesRegex(ValueError, 'unsupported-custom-argument'):
                    bridge._download(request)

    @patch.object(bridge.yt_dlp, 'YoutubeDL', ActivityYoutubeDL)
    def test_download_shows_what_ytdlp_does_and_keeps_its_log(self):
        ActivityYoutubeDL.snapshots = []
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            request = {
                'payload': {'mode': 'video', 'videoId': 'abcdefghijk'},
                'args': ['--no-quiet', 'https://www.youtube.com/watch?v=abcdefghijk'],
                'staging': str(root / 'stage'), 'progressFile': str(root / 'stage' / 'progress.json'),
                'controlFile': str(root / 'stage' / 'control'), 'logFile': str(root / 'logs' / '1.log'),
            }
            with self.assertRaisesRegex(ValueError, 'Conversion failed'):
                bridge._download(request)
            extracting, video, audio, merging = ActivityYoutubeDL.snapshots
            self.assertEqual(extracting['status'], 'preparing')
            self.assertEqual(extracting['output'], '[youtube] Extracting URL: https://www.youtube.com/watch?v=abcdefghijk')
            self.assertIsInstance(extracting['stepStartedAt'], int)
            self.assertEqual((video['status'], video['step']), ('downloading', 'video'))
            # A transfer shows its progress instead of the line before it
            self.assertNotIn('output', video)
            self.assertEqual(audio['step'], 'audio')
            self.assertEqual((merging['status'], merging['step']), ('processing', 'Merger'))
            self.assertGreaterEqual(merging['stepStartedAt'], extracting['stepStartedAt'])
            self.assertEqual(Path(request['logFile']).read_text().splitlines(), [
                '[youtube] Extracting URL: https://www.youtube.com/watch?v=abcdefghijk',
                'WARNING: [youtube] abcdefghijk: HTTP Error 500. Retrying (1/3)...',
                '[Merger] Merging formats into "Fixture.mp4"',
                'ERROR: Postprocessing: Conversion failed!',
            ])

    def test_accepts_options_the_desktop_also_accepts(self):
        bridge._validate_arguments(['--remux-video', 'mkv', '--sleep-requests', '5', '--sleep-subtitles', '10',
                                    '--ignore-errors', '--sub-langs', '-live_chat',
                                    '--compat-options', bridge._EMBEDDED_SUBTITLES_COMPAT_OPTION,
                                    'https://www.youtube.com/watch?v=abcdefghijk'])


if __name__ == '__main__':
    unittest.main()
