"""In-process yt-dlp entry point for the iOS Capacitor bridge."""

import contextlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import threading
import time

from opentubex_caption_translation import OpenTubeXCaptionTranslationPP
from opentubex_ios_ffmpeg import set_control_file
from opentubex_twitch_chat import CHAT_SUFFIX, add_twitch_chat

import yt_dlp
from yt_dlp.downloader.common import FileDownloader
from yt_dlp.postprocessor.common import PostProcessor


class _QuietLogger:
    def __init__(self):
        self.errors = []

    @property
    def last_error(self):
        return self.errors[-1] if self.errors else ''

    def debug(self, _message):
        pass

    def warning(self, _message):
        pass

    def error(self, message):
        self.errors = [*self.errors[-4:], message]


class _PartLogger:
    """Passes what yt-dlp prints for one part of a download to the activity it shows and its log.

    With a logger, yt-dlp sends every screen line to debug(), also in quiet mode.
    """

    def __init__(self, errors, on_line):
        self._errors = errors
        self._on_line = on_line

    def debug(self, message):
        if not message.startswith('[debug] '):
            self._on_line(message)

    def warning(self, message):
        self._on_line(f'WARNING: {message}')

    def error(self, message):
        self._errors.error(message)
        self._on_line(message)


class _ExtractionLogger(_QuietLogger):
    """Keeps warnings, which explain missing formats, for the renderer."""

    def __init__(self):
        super().__init__()
        self.warnings = []

    def warning(self, message):
        self.warnings.append(f'WARNING: {message}')


# Like Android's YtDlpArguments, check the options src/ytDlpArguments.js rejects in custom
# arguments again, as a compromised WebView could skip that check.
# tests/unit/yt-dlp-arguments.test.mjs keeps these lists in sync with it.
_DENIED_CUSTOM_ARGS = (
    '--alias', '--avconv-location', '--batch-file', '--cache-dir', '--compat-options', '--config-location',
    '--config-locations', '--cookies', '--download-archive', '--downloader', '--downloader-args',
    '--enable-file-urls', '--exec',
    '--exec-before-download', '--external-downloader', '--external-downloader-args', '--ffmpeg-location',
    '--js-runtimes', '--load-info-json', '--load-pages', '--metadata-from-title', '--netrc-cmd', '--output',
    '--output-na-placeholder', '--parse-metadata', '--paths', '--plugin-dirs', '--postprocessor-args', '--ppa',
    '--print-to-file', '--remote-components', '--replace-in-metadata', '--trim-file-names', '--trim-filenames',
    '--update', '--update-to', '--use-postprocessor', '--write-pages',
)
_ALLOWED_PREFIXES = ('--netrc', '--print')

# Like src/main/ytDlpDownloads.js, which reads the same lines from yt-dlp's output
_CLASSIC_PROGRESS = re.compile(r'^\[download\]\s+\d+(?:\.\d+)?%')
_EXTRACTION_START = re.compile(r'^\[[^\]]+\] Extracting URL: ')
_POSTPROCESSOR_NAME = re.compile(r'^[A-Za-z0-9]{1,40}$')
_TERMINAL_CONTROL = re.compile(r'\x1b\[[0-9;?]*[A-Za-z]|[\x00-\x08\x0b-\x1f\x7f]')
_MAX_OUTPUT_LINE_LENGTH = 300
_MAX_LOG_LINE_LENGTH = 2000
_MAX_LOG_LINES = 1000
# Lines that change nothing but the shown output reach the progress file at most this often
_OUTPUT_WRITE_INTERVAL = 0.3


def _clean_line(line, limit):
    """Strips terminal control characters, such as the colors of a custom --color always."""
    cleaned = _TERMINAL_CONTROL.sub('', line).rstrip()
    return cleaned if len(cleaned) <= limit else cleaned[:limit - 1] + '\u2026'


def _downloaded_stream(video_codec, audio_codec):
    """Which stream of a merged format yt-dlp downloads, like downloadedStream in src/main/downloadQueue.js."""
    video = str(video_codec).strip() if video_codec is not None else ''
    audio = str(audio_codec).strip() if audio_codec is not None else ''
    has_video = video not in ('', 'none', 'NA')
    has_audio = audio not in ('', 'none', 'NA')
    if video == 'none' and has_audio:
        return 'audio'
    if audio == 'none' and has_video:
        return 'video'
    return None


def _now_ms():
    return int(time.time() * 1000)
_DENIED_SHORT_ARGS = 'UaPo'
_SHORT_ARGS_WITH_VALUES = '2INOPRSafoprtu'
# Options whose next argument is a value, which yt-dlp never reads as an option.
# Every other argument is checked, as an unknown option may not take one.
_VALUES = {
    '--format', '-f', '--format-sort', '-S', '--merge-output-format', '--remux-video', '--recode-video',
    '--audio-format', '--audio-quality', '--sponsorblock-remove', '--sponsorblock-mark', '--sub-langs',
    '--sub-format', '--convert-subs', '--extractor-args', '--match-filter', '--min-filesize', '--max-filesize',
    '--dateafter', '--datebefore', '--match-title', '--reject-title', '--download-sections', '--print',
    '--playlist-end', '--playlist-start', '--playlist-items', '--socket-timeout', '--retries',
    '--fragment-retries', '--concurrent-fragments', '--limit-rate', '--sleep-interval',
    '--max-sleep-interval', '--sleep-requests', '--geo-bypass-country', '--user-agent',
    '--progress-template', '--referer', '--add-headers', '--proxy',
}
# Other metadata actions can set any field, including ones that name output files.
# This one numbers local playlist files, like LOCAL_PLAYLIST_INDEX_METADATA in src/ytDlpArguments.js.
_LOCAL_PLAYLIST_INDEX_METADATA = 'original_url:[?&]index=(?P<opentubex_playlist_index>[0-9]+)(?:&|$)'
# Other compatibility options can turn off yt-dlp's file extension safety checks. This one
# deletes embedded subtitle files, like EMBEDDED_SUBTITLES_COMPAT_OPTION in src/ytDlpArguments.js.
_EMBEDDED_SUBTITLES_COMPAT_OPTION = 'no-keep-subs'
# Like AUDIO_LANGUAGE_REGEX and MAX_AUDIO_LANGUAGES in src/ytDlpArguments.js
_AUDIO_LANGUAGE = re.compile(r'^[a-z]{2,3}(?:-[a-z0-9]{1,8}){0,3}$', re.IGNORECASE)
_MAX_AUDIO_LANGUAGES = 20


def _audio_language_format(payload):
    """The selector src/ytDlpArguments.js builds for the picked audio tracks, and their languages."""
    languages = payload.get('audioLanguages')
    if not isinstance(languages, list):
        return None, []
    picked = list(dict.fromkeys(language for language in languages
                                if isinstance(language, str) and _AUDIO_LANGUAGE.fullmatch(language)))[:_MAX_AUDIO_LANGUAGES]
    if not picked:
        return None, []
    if payload.get('mode') == 'video':
        return 'bv' + ''.join(f'+ba[language={language}]' for language in picked) + '/bv*+ba/b', picked
    if payload.get('mode') == 'audio':
        return f'ba[language={picked[0]}]/ba/b', picked[:1]
    return None, []


def _is_denied(arg):
    """Like isDeniedCustomArgument in src/ytDlpArguments.js: yt-dlp accepts unambiguous prefixes
    of long options and combined short options. Everything after `--` is a URL."""
    if arg == '--':
        return True
    if len(arg) > 1 and arg[0] == '-' and arg[1] != '-':
        for option in arg[1:]:
            if option in _DENIED_SHORT_ARGS:
                return True
            if option in _SHORT_ARGS_WITH_VALUES:
                return False
        return False
    option = arg.split('=', 1)[0]
    return (option.startswith('--') and len(option) > 2 and option not in _ALLOWED_PREFIXES and
            any(denied.startswith(option) for denied in _DENIED_CUSTOM_ARGS))


def _validate_arguments(args):
    pending = None  # an option whose value is the next argument
    for arg in args:
        if pending is not None:
            option, value, pending = pending, arg, None
        else:
            option, separator, value = arg.partition('=')
            # The staging checks confine the output template.
            generated = option in ('--output', '--parse-metadata', '--compat-options')
            if not generated and _is_denied(arg):
                raise ValueError('unsupported-custom-argument')
            if (generated or option in _VALUES) and not separator:
                pending = option
                continue
        if option == '--parse-metadata' and value != _LOCAL_PLAYLIST_INDEX_METADATA:
            raise ValueError('unsupported-custom-argument')
        if option == '--compat-options' and value != _EMBEDDED_SUBTITLES_COMPAT_OPTION:
            raise ValueError('unsupported-custom-argument')


_COOKIE_HEADER = '# Netscape HTTP Cookie File'
_COOKIE_LOCK = threading.Lock()


def _parse_cookies(text):
    """Reads the cookies of a Netscape cookie file, keyed like yt-dlp's cookie jar."""
    cookies = {}
    for line in re.split(r'\r?\n', text):
        if line.startswith('#') and not line.startswith('#HttpOnly_'):
            continue
        fields = line.removeprefix('#HttpOnly_').split('\t')
        if len(fields) != 7:
            continue
        try:
            expires = int(float(fields[4]))
        except ValueError:
            expires = 0
        # yt-dlp drops the HttpOnly prefix and stores session cookies as expiring at
        # 0 when it saves, so only compare what it keeps.
        cookies[(fields[0], fields[2], fields[5])] = (line, (fields[3], expires, fields[6]))
    return cookies


def _merge_cookies(base, result, current):
    """Applies the cookies one yt-dlp instance added or changed to the current file, keeping
    those other instances changed in the meantime, or returns None when nothing changed."""
    # yt-dlp writes the header first and ends every cookie with a newline, so this
    # rejects a save stopped inside a row. One stopped between rows looks like a
    # complete save without the remaining cookies, so no merge removes cookies.
    if not result.startswith(_COOKIE_HEADER) or not result.endswith('\n'):
        return None
    before, merged = _parse_cookies(base), _parse_cookies(current)
    changed = False
    for key, (line, state) in _parse_cookies(result).items():
        if state in (before.get(key, (None, None))[1], merged.get(key, (None, None))[1]):
            continue
        merged[key] = (line, state)
        changed = True
    if not changed:
        return None
    return _COOKIE_HEADER + '\n' + ''.join(line + '\n' for line, _ in merged.values())


@contextlib.contextmanager
def _private_cookies(path):
    """yt-dlp rewrites its cookie file when it closes. Instances that shared one could
    read another's partial write, and the last to close would discard the cookies
    YouTube rotated for the others. Each instance gets a private copy instead, which
    is merged back once it closes, like src/main/ytDlpCookieFile.js."""
    if not path:
        yield path
        return
    shared = Path(path)
    copy = None
    with _COOKIE_LOCK:
        try:
            base = shared.read_text(encoding='utf-8')
            descriptor, copy = tempfile.mkstemp(prefix='yt-dlp-cookies-', suffix='.txt')
            with os.fdopen(descriptor, 'w', encoding='utf-8') as file:
                file.write(base)
        except OSError:
            # yt-dlp reports a missing file, and without room for a copy,
            # the instance shares the file as before instead of failing.
            if copy is not None:
                Path(copy).unlink(missing_ok=True)
            copy = None
    if copy is None:
        yield path
        return
    try:
        yield copy
    finally:
        with _COOKIE_LOCK:
            try:
                merged = _merge_cookies(base, Path(copy).read_text(encoding='utf-8'),
                                        shared.read_text(encoding='utf-8'))
                if merged is not None:
                    # A complete replacement keeps the previous cookies if writing fails.
                    target = shared.resolve()
                    descriptor, replacement = tempfile.mkstemp(prefix=f'.{target.name}.', dir=target.parent)
                    try:
                        with os.fdopen(descriptor, 'w', encoding='utf-8') as file:
                            file.write(merged)
                        os.replace(replacement, target)
                    except OSError:
                        Path(replacement).unlink(missing_ok=True)
                        raise
            except OSError:
                pass
            finally:
                Path(copy).unlink(missing_ok=True)


def _option(args, name, default=None):
    try:
        return args[args.index(name) + 1]
    except (ValueError, IndexError):
        return default


def _extract(request):
    args = request['args']
    url = args[-1]
    logger = _ExtractionLogger()
    options = {
        'ignoreconfig': True,
        'noplaylist': '--flat-playlist' not in args,
        'extract_flat': '--flat-playlist' in args,
        'playlistend': int(_option(args, '--playlist-end', '0')) or None,
        'socket_timeout': int(_option(args, '--socket-timeout', '15')),
        'ignore_no_formats_error': '--ignore-no-formats-error' in args,
        'skip_download': True,
        'writesubtitles': '--write-subs' in args,
        'writeautomaticsub': '--write-auto-subs' in args,
        'subtitleslangs': [language.strip() for language in
                           _option(args, '--sub-langs', 'all').split(',') if language.strip()],
        'subtitlesformat': _option(args, '--sub-format', 'vtt'),
        'quiet': True,
        'no_warnings': True,
        'logger': logger,
    }
    if _option(args, '--format'):
        options['format'] = _option(args, '--format')
    if _option(args, '--extractor-args'):
        options['extractor_args'] = yt_dlp.parse_options([
            '--extractor-args', _option(args, '--extractor-args')
        ]).ydl_opts['extractor_args']
    with _private_cookies(request.get('cookies')) as cookies:
        if cookies:
            options['cookiefile'] = cookies
        with yt_dlp.YoutubeDL(options) as ydl:
            try:
                info = ydl.sanitize_info(ydl.extract_info(url, download=False))
            except yt_dlp.utils.DownloadError as error:
                # The renderer retries with other clients when YouTube rate-limited
                # these ones, which only the warnings show
                if any('HTTP Error 429' in warning for warning in logger.warnings):
                    raise yt_dlp.utils.DownloadError(f'HTTP Error 429: {error}') from error
                raise
    if info is None:
        raise ValueError('yt-dlp returned no media')
    if not options['extract_flat']:
        # yt-dlp appends the extraction's date and time to the title of a livestream, unlike to its fulltitle.
        info['title'] = info.get('fulltitle') or info.get('title')
        formats = info.get('formats') or []
        info['formats'] = [{key: value for key, value in entry.items()
                            if key in ('format_id', 'url', 'manifest_url', 'http_headers',
                                       'protocol', 'ext', 'container', 'vcodec', 'acodec',
                                       'width', 'height', 'fps', 'tbr', 'asr',
                                       'audio_channels', 'language', 'format_note',
                                       'dynamic_range', 'available_at', 'target_duration')}
                           for entry in formats if isinstance(entry, dict)]
        storyboard = next((entry for entry in formats
                           if entry.get('protocol') == 'mhtml'), None)
        if storyboard:
            info['storyboard'] = {key: storyboard.get(key) for key in (
                'protocol', 'width', 'height', 'fps', 'rows', 'columns',
                'fragments', 'http_headers')}
    return {'stdout': json.dumps(info, ensure_ascii=False),
            'stderr': '\n'.join(logger.warnings), 'incomplete': False}


def _download(request):
    folder = Path(request['staging'])
    folder.mkdir(parents=True, exist_ok=True)
    progress_file = Path(request['progressFile'])
    control_file = Path(request['controlFile'])
    saved_files = set()
    payload = request.get('payload', {})
    video_ids = payload.get('videoIds') if isinstance(payload.get('videoIds'), list) else []
    # Parts update their state and write the combined progress under this lock.
    progress_lock = threading.RLock()
    parts = []
    # The renderer's log of this run, which outlives the staging folder. Rewrites
    # keep the file at most twice as long as the log it holds.
    log_path = Path(request['logFile']) if request.get('logFile') else None
    log_lines = []
    if log_path is not None:
        log_path.parent.mkdir(parents=True, exist_ok=True)
        log_path.write_text('', encoding='utf-8')
    log_evicted = [False]
    last_write = [0.0]
    pending_write = [None]
    # Set once the download ends, so a pending write cannot recreate the progress file
    stop_writing = [False]

    def collect(info):
        paths = [info.get('filepath')]
        paths.extend(download.get('filepath') for download in info.get('requested_downloads') or [])
        paths.extend(target or source for source, target in info.get('__files_to_move', {}).items())
        paths.extend(chapter.get('filepath') for chapter in info.get('chapters') or [])
        saved_files.update(Path(path) for path in paths if path)

    def position(part):
        current = part['current']
        if current.get('playlistIndex'):
            return current['playlistIndex']
        video_id = current.get('currentVideoId')
        return video_ids.index(video_id) + 1 if video_id in video_ids else float('inf')

    def set_stage(part, status, step=None):
        part['status'] = status
        part['step'] = step
        stage = (status, step)
        if part['stage'] != stage:
            part['stage'] = stage
            part['stepStartedAt'] = _now_ms()

    def write_progress(force=True):
        # Like desktop and Android, show the earliest video still in progress
        # with the speed of every part of a split playlist.
        with progress_lock:
            if not force:
                # A line that yt-dlp follows with a long silence, such as the start
                # of a conversion, still reaches the row.
                remaining = last_write[0] + _OUTPUT_WRITE_INTERVAL - time.monotonic()
                if remaining > 0:
                    if pending_write[0] is None:
                        pending_write[0] = threading.Timer(remaining, flush_progress)
                        pending_write[0].daemon = True
                        pending_write[0].start()
                    return
            if pending_write[0] is not None:
                pending_write[0].cancel()
                pending_write[0] = None
            last_write[0] = time.monotonic()
            active = [part for part in parts if not part['done']]
            shown = min(active, key=position) if active else parts[0]
            speeds = [part['speed'] for part in active if part['speed'] is not None]
            speed = sum(speeds) if speeds else None
            data = {**shown['current'], 'status': shown['status'], 'percent': shown['percent'],
                    'speed': None if speed is None else FileDownloader.format_speed(speed).strip(),
                    'eta': None if shown['eta'] is None else FileDownloader.format_eta(shown['eta']).strip(),
                    'activeParts': len(active), 'stepStartedAt': shown['stepStartedAt']}
            for key in ('step', 'output'):
                if shown[key] is not None:
                    data[key] = shown[key]
            if len(parts) > 1:
                # Like desktop and Android, list the video of every part in playlist order.
                data['activeVideos'] = [{'videoId': part['current']['currentVideoId'],
                                         'title': part['current'].get('currentTitle', ''),
                                         'playlistIndex': part['current'].get('playlistIndex'),
                                         'status': part['status'], 'percent': part['percent'], 'live': False,
                                         **({'step': part['step']} if part['step'] is not None else {})}
                                        for part in sorted(active, key=position)
                                        if 'currentVideoId' in part['current']]
            progress_file.write_text(json.dumps(data), encoding='utf-8')

    def flush_progress():
        with progress_lock:
            pending_write[0] = None
            if not stop_writing[0]:
                write_progress()

    def record_line(part, message):
        """Shows what yt-dlp does besides its transfers, such as extracting, waiting or retrying."""
        if not isinstance(message, str):
            return
        for line in message.splitlines():
            if not line.strip() or line.startswith('__OPENTUBEX_') or _CLASSIC_PROGRESS.match(line):
                continue
            with progress_lock:
                if log_path is not None and not log_evicted[0]:
                    entry = _clean_line(line, _MAX_LOG_LINE_LENGTH)
                    if len(parts) > 1:
                        entry = f'[{part["index"] + 1}/{len(parts)}] {entry}'
                    log_lines.append(entry)
                    rewrite = len(log_lines) > 2 * _MAX_LOG_LINES
                    if rewrite:
                        del log_lines[:-_MAX_LOG_LINES]
                    text = ''.join(f'{logged}\n' for logged in log_lines) if rewrite else f'{entry}\n'
                    try:
                        # The app deletes the logs of older downloads, so a missing file stays deleted
                        descriptor = os.open(log_path, os.O_WRONLY | (os.O_TRUNC if rewrite else os.O_APPEND))
                        with os.fdopen(descriptor, 'w', encoding='utf-8') as log_file:
                            log_file.write(text)
                    except FileNotFoundError:
                        log_evicted[0] = True
                    except OSError:
                        pass
                part['output'] = _clean_line(line, _MAX_OUTPUT_LINE_LENGTH)
                # The next video of a playlist starts while its part still shows the previous one's processing
                if _EXTRACTION_START.match(line) and part['status'] != 'downloading':
                    set_stage(part, 'preparing')
                    part.update({'percent': 0, 'speed': None, 'eta': None})
                    write_progress()
                else:
                    write_progress(force=False)

    _validate_arguments(request['args'])
    try:
        parsed = yt_dlp.parse_options(['--ignore-config', *request['args']])
    except SystemExit:
        # yt-dlp exits after printing --help or --version. The app runs this
        # in its own process, so the exit would close the app instead of failing the download.
        raise ValueError('unsupported-custom-argument') from None
    # Inspect the unvalidated options: yt-dlp supplies bestaudio/best itself
    # for -x, so the parsed selector alone cannot identify a user's -f choice.
    requested, _ = parsed.parser.parse_args(request['args'])
    selects_codec = any(field.split(':', 1)[0].lstrip('+-') in
                        ('codec', 'vcodec', 'acodec', 'ext', 'vext', 'aext')
                        for field in parsed.ydl_opts['format_sort'])
    # The app's selector for the picked tracks, which it leaves out when custom arguments select a format
    language_format, languages = _audio_language_format(payload)
    picks_languages = language_format is not None and requested.format == language_format
    if not picks_languages:
        languages = []
    defaults = []
    if (requested.format is None or picks_languages) and not selects_codec:
        if (payload.get('mode') == 'video' and not payload.get('externalUrl')
                and not requested.extractaudio and not requested.merge_output_format
                and not requested.remuxvideo and not requested.recodevideo):
            # Each picked track, in m4a where it has one. A track without one leaves an MKV
            # instead of an MP4, which keeps every picked track.
            tracks = ''.join(f'+(bestaudio[ext=m4a][language={language}]/bestaudio[language={language}])'
                             for language in languages)
            picked = ''.join(f'+ba[language={language}]' for language in languages)
            defaults = ['--format', (f'bestvideo[vcodec^=avc1][ext=mp4]{tracks}/bv{picked}/' if languages else '') +
                        'bestvideo[vcodec^=avc1][ext=mp4]+bestaudio[ext=m4a]/best[vcodec^=avc1][ext=mp4]']
        elif payload.get('mode') == 'audio' and requested.audioformat == 'best':
            track = f'bestaudio[ext=m4a][language={languages[0]}]/bestaudio[language={languages[0]}]/' if languages else ''
            defaults = ['--format', f'{track}bestaudio[ext=m4a]/bestaudio[ext=mp3]/bestaudio/best',
                        '--audio-format', 'm4a']
    if defaults:
        # Last, so that they replace the selection of the audio tracks
        parsed = yt_dlp.parse_options(['--ignore-config', *request['args'], *defaults])
    options = parsed.ydl_opts
    logger = _QuietLogger()
    options.update({
        'paths': {'home': str(folder), 'temp': str(folder)},
        'quiet': True, 'no_warnings': True, 'logger': logger,
        # The hooks report the progress, so yt-dlp need not format it for the logger
        'noprogress': True,
        'forceprint': {}, 'print_to_file': {},
    })
    if request.get('cookies'):
        options['cookiefile'] = request['cookies']
    if request.get('bandwidth'):
        bandwidth = yt_dlp.utils.parse_bytes(str(request['bandwidth']) + 'K') or 0
        if bandwidth > 0:
            options['ratelimit'] = max(1, min(bandwidth, 10_000_000 * 1024) // max(1, request.get('concurrency', 1)))

    # The renderer limits the parts to what the playlist and its custom
    # arguments allow, like splitDownloadArguments in src/ytDlpArguments.js.
    urls = parsed.urls
    count = max(1, int(request.get('parts') or 1)) if payload.get('isPlaylist') is True else 1
    if video_ids:
        count = min(count, len(urls))
    for index in range(count):
        part_options = dict(options)
        if count == 1:
            part_urls = urls
        elif video_ids:
            # Consecutive videos keep their autonumbers in playlist order.
            start = index * len(urls) // count
            part_urls = urls[start:(index + 1) * len(urls) // count]
            part_options['autonumber_start'] = start + 1
        else:
            # Every part takes every count-th entry, so entries keep their playlist index.
            part_urls = urls
            part_options['playlist_items'] = f'{index + 1}::{count}'
        parts.append({'index': index, 'options': part_options, 'urls': part_urls, 'current': {}, 'status': 'preparing',
                      'step': None, 'output': None, 'stage': ('preparing', None), 'stepStartedAt': _now_ms(),
                      'percent': 0, 'speed': None, 'eta': None, 'done': False})

    def run_part(part):
        current = part['current']

        def report(progress):
            if control_file.exists():
                raise yt_dlp.utils.DownloadError('Download interrupted')
            total = progress.get('total_bytes') or progress.get('total_bytes_estimate') or 0
            value = progress.get('downloaded_bytes') or 0
            processing = progress.get('status') == 'finished'
            with progress_lock:
                if processing:
                    # A post-processor names its step itself
                    if 'postprocessor' not in progress:
                        set_stage(part, 'processing')
                else:
                    info = progress.get('info_dict') or {}
                    set_stage(part, 'downloading', _downloaded_stream(info.get('vcodec'), info.get('acodec')))
                # The transfer or step that follows a line shows that yt-dlp moved on
                part['output'] = None
                # Formatted later like the _speed_str and _eta_str fields that desktop and Android show.
                # Only saving the chat of a Twitch VOD says how far its step is
                part.update({'percent': progress.get('percent') or 0 if processing
                             else min(100, value * 100 / total) if total else 0,
                             'speed': None if processing else progress.get('speed'),
                             'eta': None if processing else progress.get('eta')})
                write_progress()

        def processed(progress):
            if progress['postprocessor'] == 'CurrentVideo':
                return
            name = progress['postprocessor']
            with progress_lock:
                set_stage(part, 'processing', name if isinstance(name, str) and _POSTPROCESSOR_NAME.match(name) else None)
                part['output'] = None
            report({'status': 'finished', 'postprocessor': name, 'percent': progress.get('percent')})
            if progress['status'] == 'finished' and progress['postprocessor'] == 'MoveFiles':
                collect(progress['info_dict'])

        class CollectPlaylistFilesPP(PostProcessor):
            def run(self, info):
                # Progress hooks receive a copy from before concatenation. Collect
                # the actual result after the playlist post-processors instead.
                collect(info)
                return [], info

        class CurrentVideoPP(PostProcessor):
            # Desktop and Android parse a --print video: line, which forceprint
            # cannot deliver here. This stage runs at the same point of each video.
            def run(self, info):
                title = info.get('title')
                with progress_lock:
                    current.update({
                        'currentVideoId': info.get('id') if re.fullmatch(r'[\w-]{11}', str(info.get('id')), re.ASCII) else '',
                        'currentTitle': title[:255] if isinstance(title, str) else '',
                        # Like src/ytDlpArguments.js, parts of a split playlist show the playlist
                        # index and count, and one process counts the entries it selects.
                        'playlistIndex': _positive(info.get('playlist_index' if len(parts) > 1 else 'playlist_autonumber')),
                        'playlistCount': (_positive(info.get('playlist_count')) or _positive(info.get('n_entries'))
                                          if len(parts) > 1 else _positive(info.get('n_entries'))),
                    })
                    set_stage(part, 'preparing')
                    part.update({'output': None, 'percent': 0, 'speed': None, 'eta': None})
                    write_progress()
                return [], info

        set_control_file(str(control_file))
        try:
            if control_file.exists():
                raise yt_dlp.utils.DownloadError('Download interrupted')
            # Parts run at the same time, so each needs its own copy of the cookie file.
            with _private_cookies(part['options'].get('cookiefile')) as cookies, \
                    yt_dlp.YoutubeDL({**part['options'], 'cookiefile': cookies, 'progress_hooks': [report],
                                      'postprocessor_hooks': [processed],
                                      'logger': _PartLogger(logger, lambda message: record_line(part, message))}) as ydl:
                prepare_filename = ydl.prepare_filename

                def contained_filename(*args, **kwargs):
                    # Templates may create subdirectories, but all output must remain in this
                    # job's staging directory until the security-scoped Files export succeeds.
                    # Check yt-dlp's result: it expands ~ and $VARIABLES and keeps '..' titles.
                    filename = prepare_filename(*args, **kwargs)
                    if filename and not Path(filename).resolve().is_relative_to(folder.resolve()):
                        raise ValueError('Output template must stay inside the download folder')
                    return filename

                ydl.prepare_filename = contained_filename
                ydl.add_post_processor(CurrentVideoPP(ydl), when='video')
                # Translating on the device promises to send no text anywhere, which its fallback does
                if request.get('translateCaptions'):
                    ydl.add_post_processor(OpenTubeXCaptionTranslationPP(ydl, control_file.exists), when='video')
                add_twitch_chat(ydl, control_file.exists)
                ydl.add_post_processor(CollectPlaylistFilesPP(ydl), when='playlist')
                return ydl.download(part['urls'])
        finally:
            set_control_file('')
            with progress_lock:
                part['done'] = True
                if len(parts) > 1:
                    write_progress()

    try:
        result = _run_parts(parts, run_part, control_file, logger)
    finally:
        with progress_lock:
            stop_writing[0] = True
            if pending_write[0] is not None:
                pending_write[0].cancel()
                pending_write[0] = None
    chat_files = {Path(os.path.splitext(path)[0] + CHAT_SUFFIX) for path in saved_files}
    chat_file = next((path for path in sorted(chat_files) if path.is_file()), None)
    if chat_file is not None:
        saved_files.add(chat_file)
    files = []
    for path in sorted(saved_files):
        if not path.is_file():
            continue
        if not path.resolve().is_relative_to(folder.resolve()):
            raise ValueError('Downloaded file escapes the download folder')
        files.append(str(path.relative_to(folder)))
    if result != 0:
        # yt-dlp skips playlist entries it cannot download, such as members-only
        # videos, but still reports an error after downloading the others.
        if payload.get('isPlaylist') is True and files:
            return {'files': files, 'skippedError': _redact('\n'.join(logger.errors), 2000)}
        raise ValueError(logger.last_error or 'yt-dlp could not download this media')
    return {'files': files, **({} if chat_file is None else {'chatFile': str(chat_file.relative_to(folder))})}


def _run_parts(parts, run_part, control_file, logger):
    if len(parts) == 1:
        return run_part(parts[0])
    results = [1] * len(parts)
    failures = []

    def run_thread(index):
        try:
            results[index] = run_part(parts[index])
        except Exception as error:
            failures.append(error)

    threads = [threading.Thread(target=run_thread, args=(index,)) for index in range(len(parts))]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    if control_file.exists():
        raise yt_dlp.utils.DownloadError('Download interrupted')
    # A part that stopped with an error counts like a skipped playlist entry.
    for error in failures:
        logger.error(str(error))
    return 0 if all(code == 0 for code in results) else 1


def _positive(value):
    return value if isinstance(value, int) and value > 0 else None


def _version():
    tools = {}
    for name in ('ffmpeg', 'ffprobe'):
        try:
            stdout, stderr, code = yt_dlp.utils.Popen.run(
                [name, '-version'], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            match = re.search(r'version\s+(\S+)', stdout + stderr)
            version = match.group(1) if code == 0 and match else None
        except OSError:
            version = None
        tools[name] = {'source': 'managed', 'available': version is not None,
                       'path': '', 'version': version}
    return {'version': yt_dlp.version.__version__, 'tools': tools}


def _redact(message, limit=300):
    # Signed media URLs and cookie paths can appear in yt-dlp errors.
    return re.sub(r'https?://\S+', '[media URL]', message)[:limit]


def handle(request_path, result_path):
    try:
        request = json.loads(Path(request_path).read_text(encoding='utf-8'))
        operation = request['operation']
        if operation == 'extract':
            result = _extract(request)
        elif operation == 'download':
            result = _download(request)
        elif operation == 'version':
            result = _version()
        else:
            raise ValueError('Unsupported yt-dlp operation')
    except Exception as error:
        result = {'error': type(error).__name__ + ': ' + _redact(str(error))}
    Path(result_path).write_text(json.dumps(result, ensure_ascii=False), encoding='utf-8')
