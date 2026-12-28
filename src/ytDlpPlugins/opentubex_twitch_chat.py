"""Saves the chat replay of a Twitch VOD next to its download, as `<media file>.chat.json.gz`.

Twitch deletes VODs after a few weeks, and their chat with them. The file uses the JSON format of
TwitchDownloader (https://github.com/lay295/TwitchDownloader), which can also be compressed with
gzip, so src/renderer/helpers/twitchChatFile reads both. It holds the images of the emotes and badges the chat used, for the services whose
images the user shows, so that the chat also replays offline.

src/ytDlpArguments.js asks for the chat with `--extractor-args opentubextwitchchat:images=…`. The
chat is saved before the media, so that canceling or pausing the download covers it like the rest,
and a download that quitting stopped continues where the chat was. Without the chat, the download
goes on.

The desktop app loads this file as a yt-dlp plugin; Android and iOS add the post-processors themselves.
"""

import base64
import collections
from concurrent.futures import ThreadPoolExecutor
import datetime
import gzip
import json
import os
import re
import shutil
import time

# yt-dlp stops when a `--use-postprocessor` plugin fails to import, so only the base class
# for plugins is imported here, and yt-dlp's internals where they are used.
from yt_dlp.postprocessor.common import PostProcessor

EXTRACTOR_ARGS_KEY = 'opentubextwitchchat'
CHAT_SUFFIX = '.chat.json.gz'
_CHAT_PATH_KEY = '__opentubex_twitch_chat'
# Where the chat ended up, which the desktop app prints with `--print after_video`
SAVED_CHAT_KEY = 'opentubex_chat_file'

GQL_URL = 'https://gql.twitch.tv/gql'
# Twitch's TV app, like TWITCH_TV_CLIENT_ID in src/twitchGql.js. Twitch lets the client of its
# website only read replays by their time, which skips messages where the chat is fast.
CLIENT_ID = 'ue6666qo983tsx6so1t0vnawi233wa'
CHAT_REPLAY_HASH = 'b70a3591ff0f4e0313d126c6a1502d79a1c02baebb288227c582044aa76adf6a'
BADGE_FIELDS = 'setID version title imageURL(size: NORMAL)'
BADGES_QUERY = f'query($id: ID!) {{ badges {{ {BADGE_FIELDS} }} user(id: $id) {{ broadcastBadges {{ {BADGE_FIELDS} }} }} }}'

MAX_ATTEMPTS = 5
# Twitch answers about 100 chat requests in 10 seconds, and further ones with an empty page
RATE_LIMIT_SECONDS = 10.5
MAX_RATE_LIMIT_WAITS = 6
# A chat without messages looks the same as the rate limit, and is much rarer
MAX_EMPTY_CHAT_WAITS = 3
PROGRESS_INTERVAL = 0.5
# The messages take most of the time, and the images the rest
MESSAGES_PERCENT = 90

MAX_PARALLEL_IMAGES = 6
MAX_IMAGE_BYTES = 2 * 1024 * 1024
# The most used images come first, so a chat with thousands of emotes keeps those that matter
MAX_EMBEDDED_BYTES = 50 * 1024 * 1024
MAX_LIST_BYTES = 16 * 1024 * 1024

TWITCH_EMOTE_ID = re.compile(r'[\w-]{1,64}', re.ASCII)
BADGE_IMAGE = re.compile(r'https://static-cdn\.jtvnw\.net/badges/v1/[\da-f-]{1,64}/1')
# BetterTTV's emotes that cover the emote before them
BTTV_ZERO_WIDTH = {'cvHazmat', 'cvMask', 'IceCold', 'SoSnowy', 'SantaHat', 'TopHat', 'ReinDeer', 'CandyCane'}
# Later services win when two share an emote name, like EMOTE_PROVIDERS in twitchEmotes.js
EMOTE_SERVICES = ('ffz', 'bttv', '7tv')


class ChatUnavailableError(Exception):
    """Twitch has no chat for the video, or stopped answering."""


def requested_images(extractor_args):
    """The kinds of images to save, or None when the download saves no chat."""
    args = (extractor_args or {}).get(EXTRACTOR_ARGS_KEY)
    if not isinstance(args, dict):
        return None
    return {kind for kind in args.get('images') or [] if kind in ('twitch', 'badges', *EMOTE_SERVICES)}


def convert_comment(node, video_id, channel_id):
    """A chat replay message of Twitch's API in TwitchDownloader's format, or None for an invalid one."""
    offset = node.get('contentOffsetSeconds')
    if not node.get('id') or not isinstance(offset, (int, float)):
        return None
    commenter = node.get('commenter') or {}
    message = node.get('message') or {}
    fragments = []
    for fragment in message.get('fragments') or []:
        text = fragment.get('text')
        if not isinstance(text, str):
            continue
        emote_id = (fragment.get('emote') or {}).get('emoteID')
        fragments.append({'text': text, 'emoticon': {'emoticon_id': emote_id} if emote_id else None})
    return {
        '_id': node['id'],
        'created_at': node.get('createdAt'),
        'channel_id': channel_id or '',
        'content_type': 'video',
        'content_id': video_id,
        'content_offset_seconds': offset,
        # Deleted accounts have none
        'commenter': {
            'display_name': commenter.get('displayName') or commenter.get('login') or '',
            '_id': commenter.get('id') or '',
            'name': commenter.get('login') or '',
        },
        'message': {
            'body': ''.join(fragment['text'] for fragment in fragments),
            'fragments': fragments,
            'user_badges': [{'_id': badge['setID'], 'version': badge['version']}
                            for badge in message.get('userBadges') or [] if badge.get('setID') and badge.get('version')],
            'user_color': message.get('userColor'),
        },
    }


# The emote lists of the services, like the parsers in src/renderer/views/ExternalMedia/twitchEmotes.js

def parse_bttv_emotes(payload):
    if isinstance(payload, dict):
        payload = [*(payload.get('channelEmotes') or []), *(payload.get('sharedEmotes') or [])]
    for emote in payload if isinstance(payload, list) else []:
        if emote.get('code') and re.fullmatch(r'[a-f\d]{24}', str(emote.get('id')), re.IGNORECASE):
            yield emote['code'], {
                'id': emote['id'], 'url': f'https://cdn.betterttv.net/emote/{emote["id"]}/2x.webp',
                'zeroWidth': emote['code'] in BTTV_ZERO_WIDTH}


def parse_ffz_emotes(payload):
    sets = payload.get('sets') or {}
    for set_id in payload.get('default_sets') or sets:
        for emote in (sets.get(str(set_id)) or {}).get('emoticons') or []:
            if not emote.get('name') or emote.get('modifier') is True or not isinstance(emote.get('id'), int):
                continue
            animated = isinstance(emote.get('animated'), dict)
            scale = 2 if (emote['animated'] if animated else emote.get('urls') or {}).get('2') else 1
            yield emote['name'], {
                'id': str(emote['id']), 'scale': scale, 'zeroWidth': False,
                'url': f'https://cdn.frankerfacez.com/emote/{emote["id"]}{"/animated" if animated else ""}/{scale}'}


def parse_7tv_emotes(payload):
    for emote in (payload.get('emote_set', payload) or {}).get('emotes') or []:
        if emote.get('name') and re.fullmatch(r'[a-z\d]{1,64}', str(emote.get('id')), re.IGNORECASE):
            yield emote['name'], {
                'id': emote['id'], 'url': f'https://cdn.7tv.app/emote/{emote["id"]}/2x.webp',
                # The first flag of an emote in a set makes it zero-width
                'zeroWidth': bool((emote.get('flags') or 0) & 1)}


EMOTE_LISTS = {
    'bttv': ('https://api.betterttv.net/3/cached/emotes/global',
             'https://api.betterttv.net/3/cached/users/twitch/{}', parse_bttv_emotes),
    'ffz': ('https://api.frankerfacez.com/v1/set/global',
            'https://api.frankerfacez.com/v1/room/id/{}', parse_ffz_emotes),
    '7tv': ('https://7tv.io/v3/emote-sets/global',
            'https://7tv.io/v3/users/twitch/{}', parse_7tv_emotes),
}


def _dump(value):
    # Twitch can cut an emoji in half, which UTF-8 can't write
    return json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf-8', 'replace')


class OpenTubeXTwitchChatPP(PostProcessor):
    """Saves the chat to the temporary folder before the media downloads (`stage=save`), and moves
    it next to the finished file afterwards (`stage=move`)."""

    def __init__(self, downloader=None, stage='save', stopped=None):
        super().__init__(downloader)
        self._stage = stage
        # iOS stops a download by creating a file, which its progress hooks only check during downloads
        self._stopped = stopped or (lambda: False)
        self._last_progress = 0

    def run(self, info):
        images = requested_images(self.get_param('extractor_args'))
        if images is None or info.get('extractor_key') != 'TwitchVod':
            return [], info
        # A stream that still runs gets its chat once its recording ends
        if self._stage == 'save' and not info.get('is_live'):
            self._save_chat(info, images)
        elif self._stage == 'move':
            if info.get('is_live'):
                self._save_chat(info, images)
            self._move_chat(info)
        return [], info

    def _save_chat(self, info, images):
        path = self._chat_path(os.path.splitext(self._downloader.prepare_filename(info, 'temp'))[0])
        try:
            # A download that was stopped after its chat has it already
            if not os.path.isfile(path):
                self._write_chat(info, images, path)
            info[_CHAT_PATH_KEY] = path
        except Exception as error:
            self._raise_if_stopped()
            self.report_warning(f'Unable to save the chat replay: {error}')

    def _move_chat(self, info):
        path = info.pop(_CHAT_PATH_KEY, None)
        if not path or not info.get('filepath'):
            return
        try:
            base = os.path.splitext(info['filepath'])[0]
            target = self._chat_path(base)
            if os.path.abspath(target) != os.path.abspath(path):
                target = self._reserve(base)
                try:
                    # Not a rename, which fails between file systems
                    shutil.move(path, target)
                except OSError:
                    os.remove(target)
                    raise
            info[SAVED_CHAT_KEY] = target
            self.to_screen(f'Saved the chat replay to: {target}')
        except OSError as error:
            self.report_warning(f'Unable to save the chat replay: {error}')

    @staticmethod
    def _chat_path(base, number=''):
        """Shortens a long name, as file systems only allow 255 bytes, also for the unfinished files"""
        folder, name = os.path.split(base)
        length = 255 - len(f'{number}{CHAT_SUFFIX}.pages')
        name = name.encode(errors='surrogateescape')[:length].decode(errors='ignore')
        return os.path.join(folder, f'{name}{number}{CHAT_SUFFIX}')

    @classmethod
    def _reserve(cls, base):
        """Creates the first free file. Another download of the VOD, such as of its audio or of a
        part of it, keeps its chat, also when both finish at the same time."""
        number = 1
        while True:
            target = cls._chat_path(base, f' ({number})' if number > 1 else '')
            try:
                open(target, 'xb').close()
                return target
            except FileExistsError:
                number += 1

    def _write_chat(self, info, images, path):
        video_id = re.sub(r'^v', '', str(info['id']))
        start = info.get('section_start') or 0
        length = info.get('duration')
        end = info.get('section_end')
        os.makedirs(os.path.dirname(path) or '.', exist_ok=True)

        # The pages go to a file, as the messages of a long stream don't fit a phone's memory
        pages_path = f'{path}.pages'
        self.to_screen('Downloading the chat replay')
        self._fetch_pages(info, video_id, start, end, length, pages_path)

        channel_id = None
        for page in self._read_pages(pages_path):
            channel_id = page['channel'] or channel_id
            if channel_id:
                break
        services = [service for service in EMOTE_SERVICES if service in images]
        emotes = self._load_emotes(services, channel_id)

        used_emotes, used_words, used_badges = (collections.Counter() for _ in range(3))
        unfinished = f'{path}.part'
        # Without a file name in the gzip header, which would be the unfinished one
        with open(unfinished, 'wb') as compressed, gzip.GzipFile('', 'wb', 6, compressed) as file:
            header = {
                'FileInfo': {'Version': {'Major': 1, 'Minor': 4, 'Patch': 0}, 'Generator': 'OpenTubeX',
                             'CreatedAt': datetime.datetime.now(datetime.timezone.utc).isoformat()},
                'streamer': {'name': info.get('uploader'), 'login': info.get('uploader_id'), 'id': int(channel_id or 0)},
                'video': self._describe_video(info, video_id, start, end),
            }
            file.write(_dump(header)[:-1] + b',"comments":[')
            separator = b''
            for page in self._read_pages(pages_path):
                self._raise_if_stopped()
                for comment in page['comments']:
                    offset = comment['content_offset_seconds']
                    if offset < start or (end is not None and offset > end):
                        continue
                    for badge in comment['message']['user_badges']:
                        used_badges[(badge['_id'], badge['version'])] += 1
                    for fragment in comment['message']['fragments']:
                        if fragment['emoticon']:
                            used_emotes[str(fragment['emoticon']['emoticon_id'])] += 1
                        elif emotes:
                            used_words.update(word for word in fragment['text'].split() if word in emotes)
                    file.write(separator + _dump(comment))
                    separator = b','
            file.write(b']')
            if images:
                file.write(b',"embeddedData":')
                file.write(_dump(self._embed_images(images, services, channel_id, emotes, used_emotes, used_words, used_badges)))
            file.write(b'}')
        os.replace(unfinished, path)
        os.remove(pages_path)

    @staticmethod
    def _describe_video(info, video_id, start, end):
        timestamp = info.get('timestamp')
        length = info.get('duration')
        chapters = [chapter for chapter in info.get('chapters') or [] if chapter.get('title')]
        return {
            'title': info.get('title'),
            'description': info.get('description'),
            'id': video_id,
            'created_at': None if timestamp is None
            else datetime.datetime.fromtimestamp(timestamp, datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
            'start': start,
            # The duration of a section is its own
            'end': end if end is not None else start + (length or 0),
            'length': length if length is not None else -1,
            'viewCount': info.get('view_count') or 0,
            'game': chapters[0]['title'] if chapters else None,
            'chapters': [{'startMilliseconds': int(chapter['start_time'] * 1000),
                          'lengthMilliseconds': int((chapter['end_time'] - chapter['start_time']) * 1000),
                          'type': 'GAME_CHANGE', 'description': chapter['title'], 'gameDisplayName': chapter['title']}
                         for chapter in chapters if chapter.get('start_time') is not None and chapter.get('end_time')],
        }

    @staticmethod
    def _read_pages(path):
        """The saved pages. A line that stopping the download cut off is left out."""
        try:
            with open(path, encoding='utf-8') as file:
                for line in file:
                    if not line.endswith('\n'):
                        return
                    yield json.loads(line)
        except FileNotFoundError:
            return

    def _fetch_pages(self, info, video_id, start, end, length, path):
        cursor = None
        seen = set()
        received = False
        size = 0
        try:
            with open(path, 'rb') as file:
                for line in file:
                    if not line.endswith(b'\n'):
                        break
                    size += len(line)
                    page = json.loads(line)
                    cursor, received = page['cursor'], True
                    seen = {comment['_id'] for comment in page['comments']}
                    if cursor is None:
                        return
        except FileNotFoundError:
            pass

        waits = 0
        with open(path, 'ab') as file:
            # The line that stopping the download cut off would join the next one
            file.truncate(size)
            while True:
                page = self._fetch_page(video_id, cursor, start)
                edges = page['comments']['edges']
                page_info = page['comments'].get('pageInfo') or {}
                if not edges and not page_info.get('hasNextPage'):
                    if waits >= (MAX_RATE_LIMIT_WAITS if received else MAX_EMPTY_CHAT_WAITS):
                        # An empty file would hide that a chat got lost
                        raise ChatUnavailableError('Twitch keeps limiting the requests' if received else 'Twitch returned no messages')
                    waits += 1
                    self._wait(RATE_LIMIT_SECONDS)
                    continue
                waits = 0
                received = True
                comments = [comment for comment in (convert_comment(edge.get('node') or {}, video_id, page['channel'])
                                                    for edge in edges) if comment and comment['_id'] not in seen]
                last = comments[-1]['content_offset_seconds'] if comments else start
                following = edges[-1].get('cursor') if edges and page_info.get('hasNextPage') else None
                if following == cursor or (end is not None and last > end):
                    following = None
                file.write(_dump({'cursor': following, 'channel': page['channel'], 'comments': comments}) + b'\n')
                file.flush()
                if following is None:
                    return
                cursor = following
                seen = {comment['_id'] for comment in comments}
                total = (end - start) if end is not None else length
                if total:
                    self._report(info, min(1, max(0, (last - start) / total)) * MESSAGES_PERCENT)

    def _fetch_page(self, video_id, cursor, start):
        variables = {'videoID': video_id}
        if cursor is None:
            variables['contentOffsetSeconds'] = int(start)
        else:
            variables['cursor'] = cursor
        query = [{'operationName': 'VideoCommentsByOffsetOrCursor', 'variables': variables,
                  'extensions': {'persistedQuery': {'version': 1, 'sha256Hash': CHAT_REPLAY_HASH}}}]
        for attempt in range(1, MAX_ATTEMPTS + 1):
            self._raise_if_stopped()
            try:
                video = (self._gql(query)[0].get('data') or {}).get('video')
                if video is None:
                    raise ChatUnavailableError('Twitch has no such video')
                comments = video.get('comments')
                if comments is None or comments.get('edges') is None:
                    raise ValueError('Twitch returned no messages')
                channel_id = (video.get('creator') or {}).get('id')
                return {'comments': comments, 'channel': channel_id if str(channel_id).isdigit() else None}
            except ChatUnavailableError:
                raise
            except Exception as error:
                if attempt == MAX_ATTEMPTS:
                    raise ChatUnavailableError(str(error)) from error
                self._wait(attempt)

    def _load_emotes(self, services, channel_id):
        emotes = {}
        # A channel's emotes win over the global ones of the same name
        for index in (0, 1) if channel_id else (0,):
            for service in services:
                parse = EMOTE_LISTS[service][2]
                try:
                    data = json.loads(self._request(EMOTE_LISTS[service][index].format(channel_id), MAX_LIST_BYTES))
                    for name, emote in parse(data):
                        emotes[name] = {**emote, 'service': service}
                except Exception as error:
                    self._raise_if_stopped()
                    # Channels that don't use the service have none
                    if getattr(error, 'status', None) != 404:
                        self.to_screen(f'Unable to load the {service} emotes: {error}')
        return emotes

    def _load_badges(self, channel_id):
        badges = {}
        data = self._gql({'query': BADGES_QUERY, 'variables': {'id': channel_id or '0'}}).get('data') or {}
        for badge in [*(data.get('badges') or []), *((data.get('user') or {}).get('broadcastBadges') or [])]:
            url = badge.get('imageURL')
            if url and BADGE_IMAGE.fullmatch(url):
                badges[(badge['setID'], badge['version'])] = {'title': badge.get('title') or '', 'url': f'{url[:-1]}2'}
        return badges

    def _embed_images(self, images, services, channel_id, emotes, used_emotes, used_words, used_badges):
        """The images the chat used, the most used first, in TwitchDownloader's format."""
        embedded = {'thirdParty': [], 'firstParty': [], 'twitchBadges': [], 'twitchBits': [],
                    # Whose images these are, as the chat of the others loads them while online
                    'services': sorted(images)}
        wanted = []

        def add_emote(emote_id):
            return lambda data: embedded['firstParty'].append({'id': emote_id, 'imageScale': 2, 'data': data})

        def add_word(name):
            emote = emotes[name]
            return lambda data: embedded['thirdParty'].append({
                'id': emote['id'], 'imageScale': emote.get('scale', 2), 'data': data, 'name': name,
                'isZeroWidth': emote['zeroWidth'], 'service': emote['service']})

        def add_badge(key, title):
            def add(data):
                badge = next((entry for entry in embedded['twitchBadges'] if entry['name'] == key[0]), None)
                if badge is None:
                    badge = {'name': key[0], 'versions': {}}
                    embedded['twitchBadges'].append(badge)
                badge['versions'][key[1]] = {'title': title, 'description': '', 'bytes': data}
            return add

        if 'twitch' in images:
            wanted.extend((count, f'https://static-cdn.jtvnw.net/emoticons/v2/{emote_id}/default/dark/2.0', add_emote(emote_id))
                          for emote_id, count in used_emotes.items() if TWITCH_EMOTE_ID.fullmatch(emote_id))
        if services:
            wanted.extend((count, emotes[name]['url'], add_word(name)) for name, count in used_words.items())
        if 'badges' in images and used_badges:
            try:
                badges = self._load_badges(channel_id)
                wanted.extend((count, badges[key]['url'], add_badge(key, badges[key]['title']))
                              for key, count in used_badges.items() if key in badges)
            except Exception as error:
                self._raise_if_stopped()
                self.to_screen(f'Unable to load the chat badges: {error}')

        def load(entry):
            if self._stopped():
                return None
            try:
                return self._request(entry[1], MAX_IMAGE_BYTES)
            except Exception:
                return None

        wanted.sort(key=lambda entry: -entry[0])
        self.to_screen(f'Downloading {len(wanted)} chat images')
        remaining = MAX_EMBEDDED_BYTES
        missing = 0
        for first in range(0, len(wanted), MAX_PARALLEL_IMAGES):
            self._raise_if_stopped()
            batch = wanted[first:first + MAX_PARALLEL_IMAGES]
            with ThreadPoolExecutor(MAX_PARALLEL_IMAGES) as pool:
                for (_, _, add), data in zip(batch, pool.map(load, batch)):
                    if not data or len(data) > remaining:
                        missing += 1
                        continue
                    remaining -= len(data)
                    add(base64.b64encode(data).decode())
        if missing:
            self.to_screen(f'{missing} chat images could not be saved')
        return embedded

    def _gql(self, body):
        return json.loads(self._request(GQL_URL, MAX_LIST_BYTES, json.dumps(body).encode(), {
            'Client-ID': CLIENT_ID, 'Content-Type': 'application/json'}))

    def _request(self, url, limit, data=None, headers=None):
        from yt_dlp.networking import Request

        with self._downloader.urlopen(Request(url, data=data, headers=headers or {})) as response:
            content = response.read(limit + 1)
        if len(content) > limit:
            raise ValueError('The response is too large')
        return content

    def _report(self, info, percent):
        # The app writes and sends each report
        now = time.monotonic()
        if now - self._last_progress >= PROGRESS_INTERVAL:
            self._last_progress = now
            self._hook_progress({'status': 'processing', 'percent': round(percent, 1)}, info)

    def _wait(self, seconds):
        until = time.monotonic() + seconds
        while time.monotonic() < until:
            self._raise_if_stopped()
            time.sleep(min(0.5, max(0, until - time.monotonic())))

    def _raise_if_stopped(self):
        if self._stopped():
            from yt_dlp.utils import DownloadError
            raise DownloadError('Download interrupted')


def add_twitch_chat(downloader, stopped=None):
    """Adds the post-processors to a YoutubeDL that saves a chat, as they would show up in the
    progress of other downloads."""
    if requested_images(downloader.params.get('extractor_args')) is None:
        return
    downloader.add_post_processor(OpenTubeXTwitchChatPP(downloader, 'save', stopped), when='before_dl')
    downloader.add_post_processor(OpenTubeXTwitchChatPP(downloader, 'move', stopped), when='after_move')


def install_twitch_chat():
    """Adds the post-processors to every YoutubeDL, for Android, which runs yt-dlp without plugins."""
    from yt_dlp import YoutubeDL

    original = YoutubeDL.__init__

    def init(self, *args, **kwargs):
        original(self, *args, **kwargs)
        add_twitch_chat(self)

    YoutubeDL.__init__ = init
