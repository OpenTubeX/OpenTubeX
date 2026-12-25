"""Fixes the subtitles of YouTube's automatic captions.

YouTube's WebVTT of automatic captions keeps each line until the next one starts, however long
nobody speaks, so it is made from its srv3 format, which says when each line ends.

Subtitles that YouTube machine-translates are translated from their original track.

YouTube refuses caption requests for a translation (`tlang`) with HTTP 429 unless the
account is signed in, and often even then, and a subtitle that fails stops yt-dlp's whole
download. This post-processor runs before yt-dlp writes the subtitles. YouTube translates the
automatic track, so it uses the uploader's track in that language instead where there is one.
It tries YouTube's translation of that track only when cookies are configured, and otherwise,
or when that fails, loads the track once and translates its text with the service YouTube
uses for comments.
Playback does the same in src/renderer/helpers/player/captionTranslation.js; keep the two
in sync.

The desktop app loads this file as a yt-dlp plugin; Android and iOS add the post-processor
themselves.
"""

import base64
from concurrent.futures import ThreadPoolExecutor
import re
import time
import unicodedata
import urllib.parse
from xml.etree import ElementTree

# yt-dlp stops when a `--use-postprocessor` plugin fails to import, so only the base class
# for plugins is imported here, and yt-dlp's internals where they are used.
from yt_dlp.postprocessor.common import PostProcessor

# A batch whose lines can't be mapped back is spread over its cues by length,
# so its size bounds how far the text can drift from the speech.
MAX_BATCH_CHARACTERS = 1000
MAX_PARALLEL_REQUESTS = 4
# Unpunctuated captions are cut into pieces of about this length instead
MAX_SENTENCE_CHARACTERS = 250
SENTENCE_END = re.compile(r'[.!?…。！？][\s"\'”’»)\]]*$')
# Han, Hiragana, Katakana, Thai, Lao, Khmer and Myanmar
WITHOUT_SPACES = re.compile(
    '[\u2e80-\u2fdf\u3005-\u3007\u3021-\u3029\u3038-\u303b\u3040-\u30ff\u31f0-\u31ff\u3400-\u4dbf'
    '\u4e00-\u9fff\uf900-\ufaff\uff66-\uff9f\U00020000-\U0003ffff\u0e00-\u0eff\u1780-\u17ff'
    '\u19e0-\u19ff\u1000-\u109f\ua9e0-\ua9ff\uaa60-\uaa7f]')


def _caption_params(url):
    """The query of a YouTube caption URL, or None for other URLs."""
    try:
        parsed = urllib.parse.urlsplit(url)
        if (parsed.scheme != 'https' or parsed.hostname != 'www.youtube.com' or parsed.port is not None
                or parsed.username is not None or parsed.path != '/api/timedtext'):
            return None
    except (TypeError, ValueError, AttributeError):
        return None
    return urllib.parse.parse_qs(parsed.query)


def is_automatic(url):
    return (_caption_params(url) or {}).get('kind') == ['asr']


def translation_language(url):
    """Returns the language a YouTube caption URL translates to, or None for other URLs."""
    params = _caption_params(url)
    if params is None or params.get('fmt', [''])[0] not in ('vtt', 'srt'):
        return None
    target = params.get('tlang', [''])[0]
    if not target:
        return None
    # yt-dlp names translations of uploaded tracks after both, e.g. `de-en` or `de-en-<track name>`
    source = params.get('lang', [''])[0]
    named = re.fullmatch(f'(.+?)-{re.escape(source)}(?:-.+)?', target) if source else None
    return named.group(1) if named else target


def uploaded_track_url(subtitles, url):
    """The uploader's track in the language of the automatic track a caption URL translates, if any."""
    language = (_caption_params(url) or {}).get('lang', [''])[0]
    tracks = []
    for formats in (subtitles or {}).values():
        track = next((track['url'] for track in formats or [] if isinstance(track, dict)
                      and (_caption_params(track.get('url')) or {}).get('kind', [''])[0] != 'asr'), None)
        track_language = (_caption_params(track) or {}).get('lang', [''])[0]
        if track_language:
            tracks.append((track_language, track))
    # `en` first, then `en-GB` and other tracks in that language
    return next((track for track_language, track in tracks if track_language == language), None) or next(
        (track for track_language, track in tracks if track_language.split('-')[0] == language.split('-')[0]), None)


def caption_url(url, subtitle_format, target_language=None):
    """A caption URL in the given format, translated or not. SRT holds each automatic caption
    line once, unlike the rolling WebVTT, so it is used for the track to translate."""
    parsed = urllib.parse.urlsplit(url)
    params = [(key, value) for key, value in urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
              if key not in ('tlang', 'fmt')]
    if target_language is not None:
        params.append(('tlang', target_language))
    return parsed._replace(query=urllib.parse.urlencode([*params, ('fmt', subtitle_format)])).geturl()


def _first_word(text):
    words = text.split()
    return words[0] if words else ''


def parse_srt(text):
    cues = []
    for block in re.split(r'\r?\n(?:[ \t]*\r?\n)+', text.removeprefix('\ufeff')):
        lines = re.split(r'\r?\n', block.strip())
        timing = next((index for index, line in enumerate(lines) if '-->' in line), None)
        if timing is None:
            continue
        times = lines[timing].split('-->')
        cues.append({
            'start': _first_word(times[0]),
            'end': _first_word(times[1]),
            'text': ' '.join(lines[timing + 1:]).strip(),
        })
    return cues


def serialize_subtitle(cues, subtitle_format):
    if subtitle_format == 'srt':
        return '\n'.join(f'{index + 1}\n{cue["start"]} --> {cue["end"]}\n{cue["text"]}\n'
                         for index, cue in enumerate(cues))

    def escape(text):
        return text.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
    return 'WEBVTT\n\n' + '\n'.join(
        f'{cue["start"].replace(",", ".")} --> {cue["end"].replace(",", ".")}\n{escape(cue["text"])}\n' for cue in cues)


def automatic_captions_to_vtt(text):
    """Converts srv3 automatic captions to WebVTT that rolls and times each word like YouTube's own."""
    def time_of(milliseconds):
        return (f'{milliseconds // 3_600_000:02}:{milliseconds // 60_000 % 60:02}:'
                f'{milliseconds // 1000 % 60:02}.{milliseconds % 1000:03}')

    def escape(value):
        return value.replace('\n', ' ').replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')

    lines = []
    for paragraph in ElementTree.fromstring(text).iter('p'):
        start = int(paragraph.get('t') or 0)
        end = start + int(paragraph.get('d') or 0)
        words = [(start, escape(paragraph.text or ''))]
        words += [(min(start + int(word.get('t') or 0), end - 1), escape(word.text or '')) for word in paragraph]
        # Paragraphs with only a line break scroll the lines
        if end > start and ''.join(word for _, word in words).strip():
            lines.append({'start': start, 'end': end, 'words': words})

    cues = []

    def add_cue(start, end, above, words):
        if end > start:
            # Players ignore times outside of the cue, and the next cue has the later words
            timed = ''.join(word if time <= start else f'<{time_of(time)}><c>{word}</c>' for time, word in words if time < end)
            cues.append(f'{time_of(start)} --> {time_of(end)}\n{above}{timed}\n')

    for index, line in enumerate(lines):
        start = line['start']
        end = min(line['end'], lines[index + 1]['start']) if index + 1 < len(lines) else line['end']
        # The previous line stays above this one until it ends. A cue can't time the words of
        # both lines, so each word the previous line still gets starts another cue.
        if index > 0 and lines[index - 1]['end'] > start:
            above = lines[index - 1]['words']
            above_end = min(lines[index - 1]['end'], end)
            times = [start, *(time for time, _ in above if start < time < above_end), above_end]
            for cue_start, cue_end in zip(times, times[1:]):
                add_cue(cue_start, cue_end, ''.join(word for time, word in above if time <= cue_start) + '\n', line['words'])
            start = max(start, above_end)
        add_cue(start, end, '', line['words'])
    if not cues:
        raise ValueError('YouTube returned no subtitles')
    return 'WEBVTT\n\n' + '\n'.join(cues)


def group_sentences(texts):
    """Automatic captions split sentences across cues, and a translation joins
    the fragments of a sentence again, so whole sentences are translated."""
    sentences = []
    sentence = []
    length = 0
    for index, text in enumerate(texts):
        sentence.append(index)
        length += len(text) + 1
        if SENTENCE_END.search(text) or length >= MAX_SENTENCE_CHARACTERS:
            sentences.append(sentence)
            sentence = []
            length = 0
    if sentence:
        sentences.append(sentence)
    return sentences


def distribute_text(text, weights):
    """Spreads a translated sentence over its cues in proportion to their original
    lengths, giving every cue at least one word (or character, for scripts
    written without spaces, such as Chinese and Thai)."""
    trimmed = text.strip()
    separator = ' ' if re.search(r'\s', trimmed) or not WITHOUT_SPACES.search(trimmed) else ''
    units = trimmed.split() if separator else list(trimmed)
    if len(units) < len(weights):
        return [trimmed if index == 0 else '' for index in range(len(weights))]

    total = sum(weights)
    cumulative = 0
    used = 0
    parts = []
    for index, weight in enumerate(weights):
        cumulative += weight
        remaining_cues = len(weights) - index - 1
        end = (len(units) if index == len(weights) - 1
               # Rounds halves up, like JavaScript's Math.round
               else min(max(int(len(units) * cumulative / total + 0.5), used + 1), len(units) - remaining_cues))
        parts.append(separator.join(units[used:end]))
        used = end
    return parts


def translate_cues(texts, translate):
    """Translates caption cues a few sentences at a time.

    Returns the translated text of each cue, empty for cues the translation got too short for.
    """
    batches = [[]]
    length = 0
    for sentence in group_sentences(texts):
        sentence_length = sum(len(texts[index]) + 1 for index in sentence)
        if batches[-1] and length + sentence_length > MAX_BATCH_CHARACTERS:
            batches.append([])
            length = 0
        batches[-1].append(sentence)
        length += sentence_length

    translated = list(texts)

    def translate_batch(sentences):
        sources = [' '.join(texts[index] for index in indices) for indices in sentences]
        lines = [line.strip() for line in translate('\n'.join(sources)).split('\n')]
        lines = [line for line in lines if line]
        indices = [index for sentence in sentences for index in sentence]
        # Unpunctuated captions come back as one punctuated paragraph
        parts = ([part for sentence, line in zip(sentences, lines)
                  for part in distribute_text(line, [len(texts[index]) for index in sentence])]
                 if len(lines) == len(sources)
                 else distribute_text(' '.join(lines), [len(texts[index]) for index in indices]))
        for index, part in zip(indices, parts):
            translated[index] = part

    pool = ThreadPoolExecutor(min(MAX_PARALLEL_REQUESTS, len(batches)))
    try:
        for _ in pool.map(translate_batch, batches):
            pass
    finally:
        pool.shutdown(cancel_futures=True)
    return translated


def translate_subtitle(original, subtitle_format, translate):
    """Translates the cues of an SRT track and returns them in the given format."""
    cues = parse_srt(original)
    translatable = [cue for cue in cues if any(unicodedata.category(character)[0] in 'LN' for character in cue['text'])]
    if not translatable:
        raise ValueError('The original subtitles have no text to translate')

    translated = translate_cues([cue['text'] for cue in translatable], translate)
    # A translation with fewer words than its sentence has cues leaves the later
    # ones empty, so the cue holding the text stays up for the whole sentence
    last_with_text = None
    for cue, text in zip(translatable, translated):
        cue['text'] = text
        if text != '':
            last_with_text = cue
        elif last_with_text is not None:
            last_with_text['end'] = cue['end']
    return serialize_subtitle([cue for cue in cues if cue['text'] != ''], subtitle_format)


def _varint(value):
    data = bytearray()
    while value > 0x7f:
        data.append(value & 0x7f | 0x80)
        value >>= 7
    data.append(value)
    return bytes(data)


def _integer_field(number, value):
    return _varint(number << 3) + _varint(value)


def _bytes_field(number, value):
    data = value.encode() if isinstance(value, str) else value
    return _varint(number << 3 | 2) + _varint(len(data)) + data


def comment_translation_action(text, target_language):
    """The action youtubei.js' `interact.translate` sends to translate text."""
    params = _bytes_field(1, _bytes_field(1, text))
    translation = _bytes_field(3, params) + _bytes_field(2, ' ') + _bytes_field(4, target_language)
    action = (_integer_field(1, 22) + _bytes_field(3, ' ') + _bytes_field(5, ' ') + _integer_field(2, 2)
              + _bytes_field(23, ' ') + _bytes_field(31, translation))
    return base64.urlsafe_b64encode(action).decode()


def sanitize_translation_source(text):
    """The service rejects emoji and other symbols. Matches sanitizeCommentTranslationSource."""
    return ''.join(' ' if character.isspace() else character for character in text
                   if character.isspace() or unicodedata.category(character)[0] in 'LMNPZ')


def _is_subtitle(text, subtitle_format):
    if subtitle_format == 'vtt':
        return re.match('\ufeff?WEBVTT(?:[\t \r\n]|$)', text) is not None
    return re.match(r'\ufeff?\s*\d+\s*\r?\n\d{2,}:\d{2}:\d{2},\d{3} --> \d{2,}:\d{2}:\d{2},\d{3}', text) is not None


class OpenTubeXCaptionTranslationPP(PostProcessor):
    def __init__(self, downloader=None, stopped=None):
        super().__init__(downloader)
        # iOS stops a download by creating a file, which its progress hooks only check during downloads
        self._stopped = stopped or (lambda: False)

    def _raise_if_stopped(self):
        if self._stopped():
            from yt_dlp.utils import DownloadError
            raise DownloadError('Download interrupted')

    def run(self, info):
        # Playback lookups list the subtitles with `--simulate`, which still runs this
        # Android turns it off for users translating on the device, which promises to send no text anywhere
        translates = (self.get_param('extractor_args') or {}).get('opentubex', {}).get('caption_translation') != ['off']
        if (self.get_param('simulate')
                or not (self.get_param('writesubtitles') or self.get_param('writeautomaticsub'))
                or info.get('extractor_key') != 'Youtube'):
            return [], info
        # Translations of one track share its download, or the error it failed with
        originals = {}
        for language, subtitle in (info.get('requested_subtitles') or {}).items():
            self._raise_if_stopped()
            url = subtitle.get('url')
            subtitle_format = subtitle.get('ext')
            if subtitle.get('data') is not None or subtitle_format not in ('vtt', 'srt'):
                continue
            target = translation_language(url)
            if target is None and subtitle_format == 'vtt' and is_automatic(url):
                try:
                    subtitle['data'] = automatic_captions_to_vtt(self._fetch(caption_url(url, 'srv3'), subtitle, info))
                except Exception as error:
                    self._raise_if_stopped()
                    # Left to yt-dlp, which downloads YouTube's WebVTT
                    self.report_warning(f'Unable to fix the timing of the {language} subtitles: {error}')
            if target is None or not translates:
                continue
            uploaded = uploaded_track_url(info.get('subtitles'), url)
            track = uploaded or url
            if self.get_param('cookiefile') or self.get_param('cookiesfrombrowser'):
                try:
                    # The WebVTT of translated automatic captions has the same timing as the untranslated one
                    track_format = subtitle_format if uploaded else 'srt'
                    text = self._fetch(caption_url(track, track_format, target) if uploaded or track_format != subtitle_format
                                       else url, subtitle, info)
                    if not _is_subtitle(text, track_format):
                        raise ValueError('YouTube returned no subtitles')
                    subtitle['data'] = text if track_format == subtitle_format else serialize_subtitle(parse_srt(text), 'vtt')
                    continue
                except Exception as error:
                    self.to_screen(f'YouTube did not translate the {language} subtitles, so they are translated '
                                   f'from the original track: {error}')
            source = caption_url(track, 'srt')
            try:
                if source not in originals:
                    self.to_screen(f'Downloading the {"uploaded" if uploaded else "automatic"} track '
                                   f'to translate the {language} subtitles')
                    try:
                        self._raise_if_stopped()
                        originals[source] = self._fetch(source, subtitle, info)
                    except Exception as error:
                        originals[source] = error
                        raise
                if isinstance(originals[source], Exception):
                    raise originals[source]
                self.to_screen(f'Translating the {language} subtitles')
                subtitle['data'] = translate_subtitle(
                    originals[source], subtitle_format, lambda text: self._translate(text, target, info['id']))
            except Exception as error:
                self._raise_if_stopped()
                # Left to yt-dlp, which requests YouTube's translation as it would without this
                self.report_warning(f'Unable to translate the {language} subtitles: {error}')
        return [], info

    def _fetch(self, url, subtitle, info):
        from yt_dlp.networking import Request

        sleep_interval = self.get_param('sleep_interval_subtitles') or 0
        if sleep_interval > 0:
            self.to_screen(f'Sleeping {sleep_interval} seconds ...')
            time.sleep(sleep_interval)
        extensions = {}
        # yt-dlp asks for a browser's TLS fingerprint for YouTube's subtitles where one is available
        if subtitle.get('impersonate') is not None:
            target, _ = self._downloader._parse_impersonate_targets(subtitle['impersonate'])
            if target is not None:
                extensions['impersonate'] = target
        headers = subtitle.get('http_headers') or info.get('http_headers') or {}
        with self._downloader.urlopen(Request(url, headers=headers, extensions=extensions)) as response:
            return response.read().decode('utf-8')

    def _translate(self, text, target_language, video_id):
        self._raise_if_stopped()
        try:
            translated = self._request_translation(text, target_language, video_id)
        except Exception:
            # Music notes translate fine, so they are only dropped after a rejection
            sanitized = '\n'.join(sanitize_translation_source(line) for line in text.split('\n'))
            if sanitized == text:
                raise
            self._raise_if_stopped()
            translated = self._request_translation(sanitized, target_language, video_id)
        # Keeping the original text, as playback does, would save a track partly in another language
        if not translated.strip():
            raise ValueError('YouTube returned an empty translation')
        return translated

    def _request_translation(self, text, target_language, video_id):
        youtube = self._downloader.get_info_extractor('Youtube')
        response = youtube._call_api(
            'comment/perform_comment_action', {'actions': [comment_translation_action(text, target_language)]},
            video_id, note=False, errnote='Unable to translate subtitles')
        translated = (response['frameworkUpdates']['entityBatchUpdate']['mutations'][0]
                      ['payload']['commentEntityPayload']['translatedContent']['content'])
        if not isinstance(translated, str):
            raise ValueError('YouTube did not return a translation')
        return translated


def install_caption_translation():
    """Adds the post-processor to every YoutubeDL, for Android, which runs yt-dlp without plugins."""
    from yt_dlp import YoutubeDL

    original = YoutubeDL.__init__

    def init(self, *args, **kwargs):
        original(self, *args, **kwargs)
        self.add_post_processor(OpenTubeXCaptionTranslationPP(self), when='video')

    YoutubeDL.__init__ = init
