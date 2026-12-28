import base64
import gzip
import json
from pathlib import Path
import tempfile
import types
import unittest
import urllib.parse

from yt_dlp import YoutubeDL
from yt_dlp.utils import DownloadError


ROOT = Path(__file__).resolve().parents[1]
helper = ROOT / 'src/ytDlpPlugins/opentubex_twitch_chat.py'
chat = types.ModuleType('opentubex_twitch_chat')
exec(compile(helper.read_text(encoding='utf-8'), str(helper), 'exec'), chat.__dict__)

EMPTY_PAGE = {'data': {'video': {'creator': {'id': '42'}, 'comments': {
    'edges': [], 'pageInfo': {'hasNextPage': False, 'hasPreviousPage': False}}}}}


def node(index, offset, fragments=None, **extra):
    return {'id': f'm{index}', 'contentOffsetSeconds': offset, 'createdAt': '2026-12-01T10:00:00Z',
            'commenter': {'id': '7', 'login': 'viewer', 'displayName': 'Viewer'},
            'message': {'fragments': fragments or [{'text': f'message {index}'}],
                        'userBadges': [{'setID': 'subscriber', 'version': '3'}], 'userColor': '#ff0000'}, **extra}


class TwitchChatTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.requests = []
        self.waits = []
        self.warnings = []
        self.progress = []
        self.limited = 0
        self.nodes = [
            node(0, 1, [{'text': 'hi '}, {'text': 'Kappa', 'emote': {'emoteID': '25'}}, {'text': ' catJAM'}]),
            *(node(index, index * 10) for index in range(1, 7)),
        ]

    def respond(self, url, _limit, data=None, _headers=None):
        """Twitch's API with two messages a page, and the emote services."""
        self.requests.append(url)
        if url != chat.GQL_URL:
            if url.startswith('https://api.betterttv.net/3/cached/users/'):
                return json.dumps({'channelEmotes': [{'code': 'catJAM', 'id': 'a' * 24}]}).encode()
            if 'global' in url:
                return b'[]'
            return url.encode()
        body = json.loads(data)
        if isinstance(body, dict):
            image = 'https://static-cdn.jtvnw.net/badges/v1/abc/1'
            return json.dumps({'data': {'badges': [
                {'setID': 'subscriber', 'version': '3', 'title': 'Subscriber', 'imageURL': image}], 'user': None}}).encode()
        if self.limited > 0:
            self.limited -= 1
            return json.dumps([EMPTY_PAGE]).encode()
        variables = body[0]['variables']
        first = (int(variables['cursor']) if 'cursor' in variables else
                 next((i for i, entry in enumerate(self.nodes) if entry['contentOffsetSeconds'] >= variables['contentOffsetSeconds']), len(self.nodes)))
        edges = [{'cursor': str(i + 1), 'node': self.nodes[i]} for i in range(first, min(first + 2, len(self.nodes)))]
        return json.dumps([{'data': {'video': {'creator': {'id': '42'}, 'comments': {
            'edges': edges, 'pageInfo': {'hasNextPage': first + 2 < len(self.nodes)}}}}}]).encode()

    def download(self, images='twitch,badges,bttv', stopped=None, request=None, **info):
        """Runs the download of a VOD whose media file already exists, like one whose video finished."""
        args = {} if images is None else {chat.EXTRACTOR_ARGS_KEY: {'images': images.split(',')}}
        (self.folder / 'tmp').mkdir(exist_ok=True)
        (self.folder / 'v123.mp4').write_bytes(b'video')
        ydl = YoutubeDL({'quiet': True, 'extractor_args': args, 'fixup': 'never', 'outtmpl': {'default': '%(id)s.%(ext)s'},
                         # Otherwise a section needs ffmpeg, even though its media file already exists
                         'compat_opts': {'no-direct-merge'},
                         'paths': {'home': str(self.folder), 'temp': str(self.folder / 'tmp')},
                         'postprocessor_hooks': [lambda status: self.progress.append((status['postprocessor'], status['status'], status.get('percent')))]})
        original_wait = chat.OpenTubeXTwitchChatPP._wait
        self.addCleanup(setattr, chat.OpenTubeXTwitchChatPP, '_wait', original_wait)
        chat.OpenTubeXTwitchChatPP._wait = lambda _pp, seconds: self.waits.append(seconds)
        chat.add_twitch_chat(ydl, stopped)
        for processors in ydl._pps.values():
            for processor in processors:
                processor._request = request or self.respond
                processor.report_warning = self.warnings.append
                processor.to_screen = lambda _message: None
        ydl.process_info({'id': 'v123', 'title': 'Stream', 'ext': 'mp4', 'url': 'https://media.invalid/v.mp4',
                          'extractor': 'twitch:vod', 'extractor_key': 'TwitchVod', 'webpage_url': 'https://www.twitch.tv/videos/123',
                          'uploader': 'Streamer', 'uploader_id': 'streamer', 'timestamp': 1764583200, 'duration': 70, 'view_count': 5,
                          'chapters': [{'start_time': 0, 'end_time': 70, 'title': 'Just Chatting'}], **info})
        return self.read('v123.chat.json.gz')

    def read(self, name):
        path = self.folder / name
        return json.loads(gzip.decompress(path.read_bytes())) if path.exists() else None

    def offsets(self, saved):
        return [comment['content_offset_seconds'] for comment in saved['comments']]

    def test_saves_every_message_with_the_images_it_uses_next_to_the_media(self):
        saved = self.download()
        self.assertEqual(self.offsets(saved), [1, 10, 20, 30, 40, 50, 60])
        self.assertEqual(saved['streamer'], {'name': 'Streamer', 'login': 'streamer', 'id': 42})
        self.assertEqual((saved['video']['id'], saved['video']['created_at'], saved['video']['game']),
                         ('123', '2025-12-01T10:00:00Z', 'Just Chatting'))
        self.assertEqual(saved['comments'][0]['message']['fragments'][1], {'text': 'Kappa', 'emoticon': {'emoticon_id': '25'}})

        def decoded(data):
            return base64.b64decode(data).decode()
        embedded = saved['embeddedData']
        self.assertEqual([(emote['id'], decoded(emote['data'])) for emote in embedded['firstParty']],
                         [('25', 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/2.0')])
        self.assertEqual([(emote['name'], emote['service']) for emote in embedded['thirdParty']], [('catJAM', 'bttv')])
        self.assertEqual(decoded(embedded['twitchBadges'][0]['versions']['3']['bytes']), 'https://static-cdn.jtvnw.net/badges/v1/abc/2')
        # The services whose emotes the user doesn't show learn nothing of the download
        hosts = {urllib.parse.urlsplit(url).hostname for url in self.requests}
        self.assertEqual(hosts, {'gql.twitch.tv', 'static-cdn.jtvnw.net', 'api.betterttv.net', 'cdn.betterttv.net'})
        self.assertEqual(list((self.folder / 'tmp').iterdir()), [])

    def test_waits_for_the_rate_limit_instead_of_losing_messages(self):
        original = self.respond

        def respond(url, limit, data=None, headers=None):
            if url == chat.GQL_URL and '"cursor": "4"' in (data or b'').decode() and not self.waits:
                self.limited = 2
            return original(url, limit, data, headers)
        saved = self.download(request=respond)
        self.assertEqual(self.offsets(saved), [1, 10, 20, 30, 40, 50, 60])
        self.assertEqual(self.waits, [chat.RATE_LIMIT_SECONDS] * 2)

    def test_keeps_the_download_when_the_chat_fails(self):
        def respond(url, *_args):
            raise OSError('offline')
        self.assertIsNone(self.download(request=respond))
        self.assertEqual(self.warnings, ['Unable to save the chat replay: offline'])
        self.assertTrue((self.folder / 'v123.mp4').exists())

        # A chat without messages looks the same as one that Twitch keeps back
        self.warnings.clear()
        self.limited = 1000
        self.assertIsNone(self.download())
        self.assertEqual(self.warnings, ['Unable to save the chat replay: Twitch returned no messages'])
        # The next download tries again
        self.limited = 0
        self.assertEqual(len(self.download()['comments']), 7)

    def test_continues_the_pages_of_a_stopped_download(self):
        stop = {'now': False}
        original = self.respond

        def respond(url, limit, data=None, headers=None):
            stop['now'] = '"cursor": "4"' in (data or b'').decode()
            return original(url, limit, data, headers)
        with self.assertRaises(DownloadError):
            self.download(stopped=lambda: stop['now'], request=respond)
        # Stopping can cut the last line off
        pages = next((self.folder / 'tmp').glob('*.pages'))
        with open(pages, 'ab') as file:
            file.write(b'{"cursor": "9", "comm')
        self.requests.clear()
        saved = self.download()
        self.assertEqual(self.offsets(saved), [1, 10, 20, 30, 40, 50, 60])
        self.assertLess(self.requests.count(chat.GQL_URL), 4)

    def test_cuts_the_chat_to_the_downloaded_section(self):
        whole = self.download()
        self.download(section_start=15, section_end=45, duration=70)
        # The chat of the whole VOD stays
        self.assertEqual(self.read('v123.chat.json.gz'), whole)
        saved = self.read('v123 (2).chat.json.gz')
        self.assertEqual(self.offsets(saved), [20, 30, 40])
        self.assertEqual((saved['video']['start'], saved['video']['end']), (15, 45))

    def test_other_downloads_neither_save_a_chat_nor_report_its_progress(self):
        self.assertIsNone(self.download(images=None))
        self.assertIsNone(self.download(extractor_key='Generic'))
        self.assertEqual(self.requests, [])

    def test_a_running_stream_gets_its_chat_once_the_recording_ends(self):
        saved = self.download(is_live=True)
        self.assertEqual(len(saved['comments']), 7)


if __name__ == '__main__':
    unittest.main()
