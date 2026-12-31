import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { ALLOWED_PREFIXES, DENIED_CUSTOM_ARGS, DENIED_SHORT_ARGS, EMBEDDED_SUBTITLES_COMPAT_OPTION, SHORT_ARGS_WITH_VALUES, buildYtDlpDownloadArguments, pluginArguments, isSafeDownloadFilenameTemplate, jsRuntimeArguments, ytDlpImpersonationArguments, splitDownloadArguments } from '../../src/ytDlpArguments.js'
import { EXTERNAL_PLAYBACK_INFO_OUTPUT_TEMPLATE, PLAYBACK_INFO_OUTPUT_TEMPLATE, mapExternalPlaybackMetadata, mapPlaybackCaptions, mapPlaybackFormat } from '../../src/ytDlpMetadata.js'
import { describeVideoFormat, estimateDownloadSize, listDownloadAudioTracks, selectDownloadVideo } from '../../src/renderer/helpers/downloadSize.js'

const videoId = 'jNQXAC9IVRw'

test('Chrome impersonation applies only to Rumble URLs', () => {
  for (const url of ['https://rumble.com/video', 'https://player.rumble.com/embed']) {
    assert.deepEqual(ytDlpImpersonationArguments(url), ['--impersonate', 'chrome'])
  }
  for (const url of ['https://notrumble.com/video', 'https://rumble.com.example/video', 'https://www.youtube.com/watch?v=jNQXAC9IVRw']) {
    assert.deepEqual(ytDlpImpersonationArguments(url), [])
  }
})

test('Electron runs as the JavaScript runtime only for yt-dlp builds that accept the option', () => {
  const runtime = ['--js-runtimes', 'node:/opt/OpenTubeX/opentubex']
  for (const version of ['2025.11.12', '2026.08.19', '2026.08.19.232912']) {
    assert.deepEqual(jsRuntimeArguments(version, '/opt/OpenTubeX/opentubex'), runtime)
  }
  for (const version of ['2025.11.11', '2025.10.22', 'unknown', null]) {
    assert.deepEqual(jsRuntimeArguments(version, '/opt/OpenTubeX/opentubex'), [])
  }
})

test('only downloads that need a plugin load it', () => {
  // yt-dlp stops when a `--use-postprocessor` plugin fails to import
  const plugin = ['--plugin-dirs', '/plugins', '--use-postprocessor', 'OpenTubeXCaptionTranslation:when=video']
  const video = buildYtDlpDownloadArguments({ videoId, mode: 'video' }).args
  assert.deepEqual(pluginArguments('2026.12.12', '/plugins', video), [])
  const subtitles = buildYtDlpDownloadArguments({ videoId, mode: 'video', includeSubtitles: true }).args
  assert.deepEqual(pluginArguments('2026.12.12', '/plugins', subtitles), plugin)
  // Custom arguments can write them too, with abbreviated options
  assert.deepEqual(pluginArguments('2026.12.12', '/plugins', [...video, '--embed-sub']), plugin)
  assert.deepEqual(pluginArguments('2026.12.12', '/plugins', [...subtitles, '--no-plugin-dirs']), [])
  // Older releases cannot load post-processors from a plugin folder
  assert.deepEqual(pluginArguments('2025.02.19', '/plugins', subtitles), [])
  assert.deepEqual(pluginArguments('2025.03.21', '/plugins', subtitles), plugin)
  assert.deepEqual(pluginArguments('2026.12.12', '/plugins', subtitles, { translateCaptions: false }), [])

  const chat = ['--use-postprocessor', 'OpenTubeXTwitchChat:when=before_dl;stage=save', '--use-postprocessor', 'OpenTubeXTwitchChat:when=after_move;stage=move']
  const vod = { externalUrl: 'https://www.twitch.tv/videos/123', mode: 'video', saveChat: true, chatImages: ['twitch', '7tv', 'other'] }
  const saving = buildYtDlpDownloadArguments(vod).args
  assert.equal(saving[saving.indexOf('--extractor-args') + 1], 'opentubextwitchchat:images=twitch,7tv')
  assert.deepEqual(pluginArguments('2026.12.12', '/plugins', saving), ['--plugin-dirs', '/plugins', ...chat])
  assert.deepEqual(pluginArguments('2026.12.12', '/plugins', buildYtDlpDownloadArguments({ ...vod, includeSubtitles: true }).args), [...plugin, ...chat])
  for (const without of [{ saveChat: false }, { mode: 'subtitles' }, { externalUrl: 'https://www.twitch.tv/example' }, { externalUrl: 'https://vimeo.com/123' }]) {
    assert.ok(!buildYtDlpDownloadArguments({ ...vod, ...without }).args.some(arg => arg.startsWith('opentubextwitchchat:')))
  }
})

test('the chapters to keep download as sections of their own, without the marks and cuts of the whole media', () => {
  const chapter = { startTime: '0:10:00', endTime: '0:20:00.500', chapter: { number: 3, title: 'Q&A: 100% live... at 5/6' }, splitChapters: true, embedMetadata: true }
  const { args } = buildYtDlpDownloadArguments({ videoId, mode: 'video', ...chapter })
  assert.equal(args[args.indexOf('--download-sections') + 1], '*0:10:00-0:20:00.500')
  assert.equal(args[args.indexOf('--output') + 1], '%(title).100B [%(id)s] - 003 Q&A_ 100%% live_ at 5_6.%(ext)s')
  // Their times are those of the whole media
  assert.ok(args.includes('--no-embed-chapters') && !args.includes('--split-chapters'))
  // FFmpeg only converts the media to cut it exactly
  assert.ok(!args.includes('--force-keyframes-at-cuts'))
  assert.ok(buildYtDlpDownloadArguments({ videoId, mode: 'video', ...chapter, preciseCuts: true }).args.includes('--force-keyframes-at-cuts'))

  // File names have at most 255 bytes
  const long = buildYtDlpDownloadArguments({ videoId, mode: 'video', ...chapter, chapter: { number: 1, title: '\u5b57'.repeat(200) } }).args
  assert.ok(Buffer.byteLength(long[long.indexOf('--output') + 1]) < 140)
})

test('external media downloads use their web URL without treating it as a YouTube ID', () => {
  const externalUrl = 'https://vimeo.com/123456789'
  const args = buildYtDlpDownloadArguments({ externalUrl, mode: 'video' }).args
  assert.equal(args.at(-1), externalUrl)
  assert.ok(args.includes('--no-playlist'))
  assert.equal(buildYtDlpDownloadArguments({ externalUrl: 'HTTPS://VIMEO.COM/123456789', mode: 'video' }).args.at(-1), externalUrl)
  const peerTubeUrl = 'https://video.example.org/w/aBcDeFgHiJkLmNoPqRsTuV'
  assert.equal(buildYtDlpDownloadArguments({ externalUrl: peerTubeUrl, mode: 'video' }).args.at(-1), 'peertube:video.example.org:aBcDeFgHiJkLmNoPqRsTuV')

  for (const invalidUrl of ['file:///tmp/video.mp4', 'https://user:pass@example.com/video', 'https://example.com/a b', 'https://example.com/'.padEnd(8200, 'a')]) {
    assert.throws(() => buildYtDlpDownloadArguments({ externalUrl: invalidUrl, mode: 'video' }), /invalid-media-url/)
  }
  assert.throws(() => buildYtDlpDownloadArguments({ externalUrl, videoId, mode: 'video' }), /invalid-media-url/)
  assert.throws(() => buildYtDlpDownloadArguments({ externalUrl, mode: 'video', automatic: true }), /invalid-media-url/)
  assert.throws(() => buildYtDlpDownloadArguments({ externalUrl, mode: 'video', isPlaylist: true }), /invalid-media-url/)
})

test('desktop and Android download options preserve format, subtitles, clipping, and metadata', () => {
  const { args, truncatesLongTitles } = buildYtDlpDownloadArguments({
    videoId,
    mode: 'video',
    quality: '1080',
    videoCodec: 'h264',
    videoFormat: 'mp4',
    includeSubtitles: true,
    embedSubtitles: true,
    subtitleLanguages: 'en,de',
    subtitleFormat: 'srt',
    embedThumbnail: true,
    embedMetadata: true,
    startTime: '0:10',
    endTime: '0:15'
  })
  assert.equal(truncatesLongTitles, true)
  for (const [option, value] of [['-S', 'res:1080,codec:h264'], ['--merge-output-format', 'mp4'],
    ['--remux-video', 'mp4'], ['--sub-langs', 'en,de'], ['--sub-format', 'srt/best'],
    ['--download-sections', '*0:10-0:15']]) {
    assert.equal(args[args.indexOf(option) + 1], value)
  }
  assert.equal(args[args.indexOf('--embed-subs') + 2], EMBEDDED_SUBTITLES_COMPAT_OPTION)
  assert.ok(args.includes('--embed-thumbnail'))
  assert.ok(args.includes('--embed-metadata'))
  assert.equal(args.at(-1), `https://www.youtube.com/watch?v=${videoId}`)
})

test('embedded subtitles keep an existing file of the same name that yt-dlp embeds instead of downloading', () => {
  const payload = { videoId, mode: 'video', includeSubtitles: true, embedSubtitles: true }
  // With `--no-overwrites`, which automatic downloads also pass, the embedded file can be an earlier download's
  for (const options of [{ customArgs: '-iw' }, { customArgs: '--no-overwr' }, { automatic: true, channelId: 'UCxxxxxxxxxxxxxxxxxxxxxx' }]) {
    const { args } = buildYtDlpDownloadArguments({ ...payload, ...options })
    assert.ok(args.includes('--embed-subs'), JSON.stringify(options))
    assert.ok(!args.includes(EMBEDDED_SUBTITLES_COMPAT_OPTION), JSON.stringify(options))
  }
  assert.ok(buildYtDlpDownloadArguments(payload, '-w').args.every(arg => arg !== EMBEDDED_SUBTITLES_COMPAT_OPTION))
})

test('YouTube downloads ask for the rate-limit fallback client without overriding custom extractor arguments', () => {
  const extractorArguments = args => args.flatMap((arg, index) => args[index - 1] === '--extractor-args' ? [arg] : [])
  assert.deepEqual(extractorArguments(buildYtDlpDownloadArguments({ videoId, mode: 'video' }).args),
    ['youtube:player_client=default,ios_producer'])
  // yt-dlp keeps only the last --extractor-args of a site, so custom ones come after the built-in ones
  const custom = buildYtDlpDownloadArguments(
    { videoId, mode: 'subtitles', customArgs: '--extractor-args youtube:player_client=web' },
    '--extractor-args youtube:po_token=web.gvs+fixture'
  ).args
  assert.deepEqual(extractorArguments(custom), [
    'youtube:player_client=default,ios_producer;skip=translated_subs',
    'youtube:po_token=web.gvs+fixture',
    'youtube:player_client=web'
  ])
  assert.deepEqual(extractorArguments(buildYtDlpDownloadArguments({ externalUrl: 'https://vimeo.com/123456789', mode: 'video' }).args), [])
})

test('audio and subtitle-only downloads use the selected conversion formats', () => {
  const audio = buildYtDlpDownloadArguments({ videoId, mode: 'audio', audioFormat: 'opus' }).args
  assert.ok(audio.includes('--extract-audio'))
  assert.equal(audio[audio.indexOf('--audio-format') + 1], 'opus')
  const subtitles = buildYtDlpDownloadArguments({ videoId, mode: 'subtitles', subtitleFormat: 'vtt', embedMetadata: true }).args
  assert.ok(subtitles.includes('--skip-download'))
  assert.ok(subtitles.includes('--no-quiet'))
  assert.ok(!subtitles.includes('--embed-metadata'))
})

test('local playlists number files by playlist position and escape literal title placeholders', () => {
  const args = buildYtDlpDownloadArguments({ videoIds: [videoId, 'BaW_jenozKc'], mode: 'video', isPlaylist: true, title: '100% / Music' }).args
  // yt-dlp's autonumber skips videos that fail, which would rename the files after them.
  assert.deepEqual(args.slice(-2), [`https://www.youtube.com/watch?v=${videoId}&index=1`, 'https://www.youtube.com/watch?v=BaW_jenozKc&index=2'])
  // yt-dlp copies the position from the URL with this Python expression.
  const [field, pattern] = args[args.indexOf('--parse-metadata') + 1].split(/:(.*)/s)
  assert.equal(field, 'original_url')
  const position = new RegExp(pattern.replaceAll('(?P<', '(?<'))
  assert.deepEqual(args.slice(-2).map(url => url.match(position)?.groups.opentubex_playlist_index), ['1', '2'])
  assert.match(args[args.indexOf('--output') + 1], /^100%% _ Music\/%\(opentubex_playlist_index\)03d - /)
  // A selection of a YouTube playlist's videos downloads only them and keeps their playlist positions.
  const selection = buildYtDlpDownloadArguments({ playlistId: 'PL1234567890', videoIds: [videoId, 'BaW_jenozKc'], playlistIndexes: [2, 5], mode: 'video', isPlaylist: true }).args
  assert.ok(selection.includes('--no-playlist'))
  assert.deepEqual(selection.slice(-2), [`https://www.youtube.com/watch?v=${videoId}&index=2`, 'https://www.youtube.com/watch?v=BaW_jenozKc&index=5'])
  assert.throws(() => buildYtDlpDownloadArguments({ videoIds: [videoId], playlistIndexes: [0], mode: 'video', isPlaylist: true }), /invalid-playlist-indexes/)
})

test('file name templates that name the playlist or its index place the files on their own', () => {
  const output = payload => {
    const { args } = buildYtDlpDownloadArguments({ mode: 'video', isPlaylist: true, ...payload })
    return args[args.indexOf('--output') + 1]
  }
  const remote = { playlistId: 'PL1234567890' }
  const local = { videoIds: [videoId], title: 'My List' }
  for (const [filenameTemplate, expectedRemote, expectedLocal] of [
    ['Music/{playlist}/{id}.{ext}', 'Music/%(playlist_title)s/%(id)s.%(ext)s', 'Music/My List/%(id)s.%(ext)s'],
    ['{playlist_index} - {id}.{ext}', '%(playlist_index)03d - %(id)s.%(ext)s', '%(opentubex_playlist_index)03d - %(id)s.%(ext)s'],
    ['{id}.{ext}', '%(playlist_title)s/%(playlist_index)03d - %(id)s.%(ext)s', 'My List/%(opentubex_playlist_index)03d - %(id)s.%(ext)s'],
  ]) {
    assert.equal(output({ ...remote, filenameTemplate }), expectedRemote)
    assert.equal(output({ ...local, filenameTemplate }), expectedLocal)
  }
  // A template can also spell out the name of the playlist's folder.
  assert.equal(output({ ...local, filenameTemplate: 'My List/{id}.{ext}' }), 'My List/%(id)s.%(ext)s')
})

test('playlists split into processes that keep playlist order and numbering', () => {
  const remote = { playlistId: 'PL1234567890', isPlaylist: true, videoCount: 2, mode: 'video' }
  const remoteArgs = buildYtDlpDownloadArguments(remote).args
  const remoteSplit = splitDownloadArguments(remote, remoteArgs, 3)
  // Parts show the playlist index and count, which their own selection would change.
  assert.match(remoteArgs.find(arg => arg.includes('__OPENTUBEX_PREPARING__')), /playlist_index/)
  assert.deepEqual(remoteSplit.shared, remoteArgs.slice(0, -1))
  // The video count leaves no process without an entry.
  assert.deepEqual(remoteSplit.parts, [
    ['--playlist-items', '1::2', 'https://www.youtube.com/playlist?list=PL1234567890'],
    ['--playlist-items', '2::2', 'https://www.youtube.com/playlist?list=PL1234567890']
  ])

  const local = { videoIds: [videoId, 'BaW_jenozKc', 'aaaaaaaaaaa'], isPlaylist: true, mode: 'video' }
  assert.deepEqual(splitDownloadArguments(local, buildYtDlpDownloadArguments(local).args, 2).parts, [
    ['--autonumber-start', '1', `https://www.youtube.com/watch?v=${videoId}&index=1`],
    ['--autonumber-start', '2', 'https://www.youtube.com/watch?v=BaW_jenozKc&index=2', 'https://www.youtube.com/watch?v=aaaaaaaaaaa&index=3']
  ])

  // An abbreviated custom entry selection applies to the whole playlist.
  const selected = { ...remote, videoCount: 10, customArgs: '--playlist-i 1:5' }
  const selectedArgs = buildYtDlpDownloadArguments(selected).args
  assert.deepEqual(splitDownloadArguments(selected, selectedArgs, 3).parts, [selectedArgs.slice(-1)])
  // One process counts the entries it selects.
  assert.match(selectedArgs.find(arg => arg.includes('__OPENTUBEX_PREPARING__')), /playlist_autonumber/)
  // Without a count, extra processes could find no entry.
  const uncounted = { ...remote, videoCount: undefined }
  assert.equal(splitDownloadArguments(uncounted, buildYtDlpDownloadArguments(uncounted).args, 3).parts.length, 1)
  // Concatenation and file names without an index need every entry in one process.
  for (const options of [{ customArgs: '--concat-playlist always' }, { filenameTemplate: '{playlist}/{title}.{ext}' }]) {
    const payload = { ...remote, ...options }
    assert.equal(splitDownloadArguments(payload, buildYtDlpDownloadArguments(payload).args, 3).parts.length, 1)
  }
  // A field name in a local playlist's title is literal text.
  const literalIndex = { ...local, title: 'Mix %(autonumber)s', filenameTemplate: '{playlist}/{title}.{ext}' }
  assert.equal(splitDownloadArguments(literalIndex, buildYtDlpDownloadArguments(literalIndex).args, 3).parts.length, 1)
  const neverConcatenated = { ...remote, customArgs: '--concat-playlist never' }
  assert.equal(splitDownloadArguments(neverConcatenated, buildYtDlpDownloadArguments(neverConcatenated).args, 3).parts.length, 2)
  const single = { videoId, mode: 'video' }
  assert.equal(splitDownloadArguments(single, buildYtDlpDownloadArguments(single).args, 3).parts.length, 1)
})

test('local playlist titles cannot expand into home or environment paths or name a Windows device', () => {
  // eslint-disable-next-line no-template-curly-in-string -- a literal shell expansion in a title
  for (const [title, folder] of [['$HOME', '_HOME'], ['${HOME}', '_{HOME}'], ['~root', '_root'], ['CON.txt', '_CON.txt']]) {
    const args = buildYtDlpDownloadArguments({ videoIds: [videoId], mode: 'video', isPlaylist: true, title }).args
    assert.ok(args[args.indexOf('--output') + 1].startsWith(`${folder}/`), title)
  }
})

test('invalid IDs and custom executable overrides cannot reach either runtime', () => {
  assert.throws(() => buildYtDlpDownloadArguments({ videoId: 'bad', mode: 'audio' }), /invalid-video-id/)
  assert.throws(() => buildYtDlpDownloadArguments({ videoIds: Array(501).fill(videoId), mode: 'video' }), /too-many-videos/)
  for (const customArgs of ['--exec "touch /tmp/pwned"', '--ffmpeg-location=/tmp/ffmpeg', '--avconv-location=/tmp/ffmpeg',
    '--remote-components ejs:github', '--external-downloader custom-binary', '--plugin-dirs /tmp/plugins',
    '--config-locations /tmp/yt-dlp.conf', "--exec-befor 'touch /tmp/pwned'", '--use-postprocessor Exec:exec_cmd=id', '--netrc-cmd id', '--js-runtimes=node:/tmp/node']) {
    assert.throws(() => buildYtDlpDownloadArguments({ videoId, mode: 'custom', customArgs }), /unsupported-custom-argument/)
    assert.throws(() => buildYtDlpDownloadArguments({ videoId, mode: 'video' }, customArgs), /unsupported-custom-argument/)
  }
})

test('custom arguments cannot write files, load inputs or replace yt-dlp', () => {
  // `--print-to-file` can write a yt-dlp config whose `--exec` runs on the next download.
  for (const customArgs of ["--print-to-file '--exec id' ~/.config/yt-dlp/config", '--print-to-f=x y', '-o /tmp/x', '-o/tmp/x',
    '--output=/tmp/x', '--out /tmp/x', '-P /tmp', '-xP/tmp', '--paths=temp:/tmp', '-a urls.txt', '--batch-file urls.txt',
    '-ka urls.txt', '--load-info-json info.json', '--cookies ~/.config/yt-dlp/config', '--cache-dir /tmp',
    '--download-archive ~/.bashrc', '--output-na-placeholder ../..', '--ppa ffmpeg:-y', '--postprocessor-args=ffmpeg:-y',
    '-U', '-xU', '--update', '--update-to evil/yt-dlp@latest', '--write-pages', '--write-pa', '--load-pages', '--load-p',
    // `__finaldir` moves the finished file to any folder, and `all` includes allow-unsafe-ext.
    '--parse-metadata "post_process:/home/user/.config/autostart:(?P<__finaldir>.+)"', '--parse-m=title:%(filepath)s',
    '--replace-in-metadata __finaldir .* /tmp', '--metadata-from-title %(__finaldir)s', '--compat-options all',
    '--compat=allow-unsafe-ext', '--config-location=/tmp/yt-dlp.conf', '--no-simulate --', '--trim-filenames 1', '--trim-file=1', '--trim 1',
    // Quotes inside an argument join its parts, as in a shell.
    '"--ex"ec id', '--o"utput" /tmp/x']) {
    assert.throws(() => buildYtDlpDownloadArguments({ videoId, mode: 'custom', customArgs }), /unsupported-custom-argument/, customArgs)
    assert.throws(() => buildYtDlpDownloadArguments({ videoId, mode: 'video' }, customArgs), /unsupported-custom-argument/, customArgs)
  }
})

test('filename templates cannot leave the download folder', () => {
  // yt-dlp ignores --paths for absolute templates, expands ~ and environment
  // variables, and reads `TYPES:` as the files a template applies to.
  for (const filenameTemplate of ['/tmp/{title}', '\\\\server\\share\\{title}', 'C:\\Users\\{title}', 'c:{title}', '~/{title}',
    // eslint-disable-next-line no-template-curly-in-string -- a literal shell expansion in a template
    '../{title}', 'Music/../../{title}', 'Music\\..\\{title}', ' .. /{title}', '$HOME/{title}', '${HOME}/{title}',
    '%USERPROFILE%\\{title}', '%(uploader|..)s/{title}', 'thumbnail:/tmp/x', 'Subtitle,thumbnail:x', 'pl_infojson:../x',
    // An uploader named `C` would make a Windows drive, and an empty title would leave `..`.
    '{author}:/outside.{ext}', '..{title}/{id}.{ext}', '.{author}.{title}/{id}.{ext}']) {
    assert.throws(() => buildYtDlpDownloadArguments({ videoId, mode: 'video', filenameTemplate }), /invalid-filename-template/, filenameTemplate)
    assert.equal(isSafeDownloadFilenameTemplate(filenameTemplate), false, filenameTemplate)
  }
  for (const filenameTemplate of ['{playlist}/{playlist_index} - {title}.{ext}', 'Music/{author}...{title}', 'Chapter 1: {title}', '']) {
    const args = buildYtDlpDownloadArguments({ videoId, mode: 'video', filenameTemplate }).args
    assert.ok(!args[args.indexOf('--output') + 1].startsWith('/'), filenameTemplate)
  }
  // The literal playlist title can complete a type prefix or a drive letter.
  for (const title of ['thumbnail', 'C']) {
    assert.throws(() => buildYtDlpDownloadArguments({ videoId, mode: 'video', title, filenameTemplate: '{playlist}:/outside' }), /invalid-filename-template/, title)
  }
  // Only text fields that name a folder get the dot-only value check.
  assert.deepEqual(buildYtDlpDownloadArguments({ videoId, mode: 'video', filenameTemplate: '{author}/{title}.{ext}' }).directoryFields, ['uploader'])
  assert.deepEqual(buildYtDlpDownloadArguments({ videoId, mode: 'video' }).directoryFields, [])
})

test('custom arguments keep unrelated long and short options', () => {
  const customArgs = '--no-exec --cookies-from-browser firefox --print title --netrc -f bestaudio -fbestaudio -xk -S res:720 -t mp3 --no-update'
  const { args } = buildYtDlpDownloadArguments({ videoId, mode: 'custom', customArgs })
  for (const argument of ['--cookies-from-browser', '--print', '--netrc', '-fbestaudio', '-xk', '-t', '--no-update']) {
    assert.ok(args.includes(argument), argument)
  }
  const quoted = buildYtDlpDownloadArguments({ videoId, mode: 'custom', customArgs: '--format="bv*+ba" --match-filters "duration > 60" -S\'res:720\'' }).args
  for (const argument of ['--format=bv*+ba', 'duration > 60', '-Sres:720']) {
    assert.ok(quoted.includes(argument), argument)
  }
  assert.ok(!quoted.some((argument) => argument.includes('"')))
})

test('playback mapping retains alternate audio and live stream timing', () => {
  const format = mapPlaybackFormat({
    format_id: '140-2',
    url: 'https://example.test/audio',
    protocol: 'https',
    ext: 'm4a',
    acodec: 'mp4a.40.2',
    vcodec: 'none',
    language: 'de',
    tbr: 128.5,
    available_at: '123',
    fragments: [{}, {}]
  })
  assert.equal(format.language, 'de')
  assert.equal(format.bitrate, 128500)
  assert.equal(format.availableAt, 123)
  assert.equal(format.fragmentCount, 2)
  assert.equal(format.height, null)
})

test('download estimates combine separate streams and respect the resolution cap and time range', () => {
  const formats = [
    { vcodec: 'none', acodec: 'opus', tbr: 128 },
    { vcodec: 'avc1.4d401e', acodec: 'mp4a.40.2', width: 360, height: 640, filesize: 4000000 },
    { vcodec: 'avc1.64001f', acodec: 'none', width: 720, height: 1280, filesize_approx: 12000000 },
    { vcodec: 'vp9', acodec: 'none', width: 720, height: 1280, filesize: 9000000, tbr: 1000 }
  ].map(mapPlaybackFormat)
  const info = { duration: 100, formats }
  const video = { mode: 'video' }
  assert.equal(estimateDownloadSize(info, video, '480'), 4000000)
  assert.equal(estimateDownloadSize(info, video, '1080'), 10600000)
  assert.equal(estimateDownloadSize(info, { ...video, videoCodec: 'h264', startTime: '00:50' }, '720'), 6800000)
  // With no H.265 stream, yt-dlp picks H.264 before VP9.
  assert.equal(estimateDownloadSize(info, { ...video, videoCodec: 'h265' }, '720'), 13600000)
  assert.equal(estimateDownloadSize(info, { mode: 'audio' }, 'opus'), 1600000)
  assert.equal(estimateDownloadSize({ ...info, isLive: true }, video, ''), null)
})

test('downloads pick audio tracks by validated language and tag merged tracks with theirs', () => {
  const argsFor = (payload) => buildYtDlpDownloadArguments({ videoId, filenameTemplate: '{title}.{ext}', ...payload }).args
  const valueAfter = (args, option) => args[args.indexOf(option) + 1]

  const video = argsFor({ mode: 'video', audioLanguages: ['de-DE', 'en-US-desc', 'de-DE', 'fr]+ba', 'x', 7] })
  assert.equal(valueAfter(video, '-f'), 'bv+ba[language=de-DE]+ba[language=en-US-desc]/bv*+ba/b')
  assert.ok(video.includes('--audio-multistreams'))
  // Only the metadata switch embeds the title and description that come with the language labels
  assert.ok(!video.includes('--embed-metadata'))

  const single = argsFor({ mode: 'video', audioLanguages: ['de'] })
  assert.equal(valueAfter(single, '-f'), 'bv+ba[language=de]/bv*+ba/b')
  assert.ok(!single.includes('--audio-multistreams'))

  assert.equal(valueAfter(argsFor({ mode: 'audio', audioLanguages: ['ja', 'de'] }), '-f'), 'ba[language=ja]/ba/b')
  for (const audioLanguages of [undefined, [], ['de;rm'], 'de']) {
    assert.ok(!argsFor({ mode: 'video', audioLanguages }).includes('-f'))
  }
  // A format the custom arguments select wins, even a global one set before the picked tracks
  const custom = buildYtDlpDownloadArguments({ videoId, filenameTemplate: '{title}.{ext}', mode: 'video', audioLanguages: ['de', 'en'] }, '-f best').args
  assert.deepEqual(custom.filter(argument => argument === '-f' || argument === '--audio-multistreams'), ['-f'])
  assert.ok(!argsFor({ mode: 'video', audioLanguages: ['de'], customArgs: '--format=bv' }).some(argument => argument.includes('language=')))
})

test('download audio tracks list each language once with the default track first', () => {
  const formats = [
    { vcodec: 'none', acodec: 'opus', language: 'de-DE', format_note: 'German (Germany), low', filesize: 1000000 },
    { vcodec: 'none', acodec: 'opus', language: 'en-US-desc', format_note: 'English (United States) descriptive, medium', filesize: 3000000 },
    { vcodec: 'none', acodec: 'opus', language: 'de-DE', format_note: 'German (Germany), medium', filesize: 2000000 },
    { vcodec: 'none', acodec: 'opus', language: 'en-US', format_note: 'English (United States) original (default), medium', filesize: 4000000 },
    // Downloads can't select a language that isn't a language tag
    { vcodec: 'none', acodec: 'opus', language: 'English [CC]', filesize: 3000000 },
    { vcodec: 'vp9', acodec: 'none', width: 1280, height: 720, filesize: 10000000 },
    { vcodec: 'avc1.640028', acodec: 'mp4a.40.2', width: 1920, height: 1080, filesize: 50000000 }
  ].map(mapPlaybackFormat)
  const info = { formats }
  assert.deepEqual(listDownloadAudioTracks(info), [
    { language: 'en-US', kind: 'original' },
    { language: 'de-DE', kind: '' },
    { language: 'en-US-desc', kind: 'descriptive' }
  ])
  // yt-dlp keeps the audio of the combined format, so picked tracks join the video-only one
  assert.equal(estimateDownloadSize(info, { mode: 'video' }, ''), 50000000)
  const picked = { mode: 'video', audioLanguages: ['de-DE', 'en-US'] }
  assert.equal(selectDownloadVideo(info, picked, '').height, 720)
  assert.equal(estimateDownloadSize(info, picked, ''), 16000000)
  // A missing track falls back to yt-dlp's default selection
  assert.equal(estimateDownloadSize(info, { mode: 'video', audioLanguages: ['fr'] }, ''), 50000000)
  // A codec preference ranks each language's audio codecs, like yt-dlp's `-S codec:…`
  const dubbed = {
    formats: [
      { vcodec: 'none', acodec: 'opus', language: 'de-DE', filesize: 1000000 },
      { vcodec: 'none', acodec: 'mp4a.40.2', language: 'de-DE', audio_channels: 6, filesize: 2000000 },
      { vcodec: 'avc1.640028', acodec: 'none', width: 1280, height: 720, filesize: 10000000 }
    ].map(mapPlaybackFormat)
  }
  assert.equal(estimateDownloadSize(dubbed, { mode: 'video', audioLanguages: ['de-DE'] }, ''), 12000000)
  assert.equal(estimateDownloadSize(dubbed, { mode: 'video', videoCodec: 'h264', audioLanguages: ['de-DE'] }, ''), 11000000)
  assert.equal(estimateDownloadSize(info, { mode: 'audio', audioLanguages: ['de-DE'] }, ''), 2000000)
})

test('download resolution choices name the stream yt-dlp picks like YouTube does', () => {
  const formats = [
    { vcodec: 'avc1.640028', acodec: 'none', width: 1920, height: 800, fps: 30 },
    { vcodec: 'vp09.02.51.10', acodec: 'none', width: 3840, height: 1600, fps: 59.94, dynamic_range: 'HDR10' }
  ].map(mapPlaybackFormat)
  const info = { formats }
  const portrait = mapPlaybackFormat({ vcodec: 'av01.0.08M.08', acodec: 'none', width: 1080, height: 1920, fps: 30 })
  assert.deepEqual(describeVideoFormat(selectDownloadVideo(info, { mode: 'video' }, '1080')), { quality: '1080p', codec: 'H.264' })
  assert.deepEqual(describeVideoFormat(selectDownloadVideo(info, { mode: 'video' }, '')), { quality: '2160p60 HDR', codec: 'VP9' })
  assert.deepEqual(describeVideoFormat(portrait), { quality: '1080p', codec: 'AV1' })
  assert.equal(selectDownloadVideo(info, { mode: 'audio' }, '1080'), null)
})

test('a video codec preference also prioritizes audio codec over frame rate and channel count', () => {
  const video = { mode: 'video' }
  const h264 = { ...video, videoCodec: 'h264' }
  const stream = { vcodec: 'avc1.64001f', width: 1280, height: 720 }
  const combined = {
    formats: [
      { ...stream, acodec: 'opus', fps: 30, filesize: 10000000 },
      { ...stream, acodec: 'mp4a.40.2', fps: 60, filesize: 20000000 }
    ].map(mapPlaybackFormat)
  }
  assert.equal(estimateDownloadSize(combined, video, '720'), 20000000)
  assert.equal(estimateDownloadSize(combined, h264, '720'), 10000000)

  const separate = {
    formats: [
      { vcodec: 'none', acodec: 'opus', audio_channels: 2, filesize: 1000000 },
      { vcodec: 'none', acodec: 'mp4a.40.2', audio_channels: 6, filesize: 2000000 },
      { ...stream, acodec: 'none', filesize: 12000000 }
    ].map(mapPlaybackFormat)
  }
  assert.equal(estimateDownloadSize(separate, video, '720'), 14000000)
  assert.equal(estimateDownloadSize(separate, h264, '720'), 13000000)
})

test('audio extraction from a combined format excludes the video bitrate', () => {
  const format = mapPlaybackFormat({ vcodec: 'vp9', acodec: 'opus', tbr: 2000, abr: 96, filesize: 25000000 })
  const info = { duration: 100, formats: [format] }
  assert.equal(estimateDownloadSize(info, { mode: 'audio' }, ''), 1200000)
  format.audioBitrate = null
  assert.equal(estimateDownloadSize(info, { mode: 'audio' }, ''), null)
})

test('caption mapping separates translated tracks and rejects non-HTTPS URLs', () => {
  const result = mapPlaybackCaptions({
    en: { ext: 'vtt', url: 'https://www.youtube.com/api/timedtext?lang=en', name: 'English' },
    // How yt-dlp names the translation of an uploaded track that has a name
    'de-en-Example': { ext: 'vtt', url: 'https://www.youtube.com/api/timedtext?lang=en&tlang=de-en-Example', name: 'German' },
    fr: { ext: 'vtt', url: 'file:///private/cookies.txt' }
  })
  assert.equal(result.captions.length, 1)
  assert.equal(result.captionTranslations.length, 1)
  assert.equal(result.captionTranslations[0].language, 'de')
})

test('external metadata keeps optional counts, context, and chapter boundaries', () => {
  // The download prompt offers the chapters of YouTube videos too
  for (const template of [EXTERNAL_PLAYBACK_INFO_OUTPUT_TEMPLATE, PLAYBACK_INFO_OUTPUT_TEMPLATE]) assert.match(template, /"chapters"/)
  assert.match(EXTERNAL_PLAYBACK_INFO_OUTPUT_TEMPLATE, /"subtitles"/)
  assert.doesNotMatch(PLAYBACK_INFO_OUTPUT_TEMPLATE, /"subtitles"/)
  const result = mapExternalPlaybackMetadata({
    duration: 30,
    like_count: 0,
    concurrent_view_count: 123,
    artists: ['Artist A', '', null, 'Artist B'],
    tags: ['topic'],
    chapters: [
      { start_time: 0, title: 'Intro' },
      { start_time: 10, end_time: 20, title: 'Part one' },
      { start_time: -1, end_time: 5, title: 'Invalid' },
      { start_time: 20, title: 'Outro' }
    ]
  })
  assert.equal(result.likeCount, 0)
  assert.equal(result.concurrentViewCount, 123)
  assert.deepEqual(result.artists, ['Artist A', 'Artist B'])
  assert.deepEqual(result.tags, ['topic'])
  assert.deepEqual(mapExternalPlaybackMetadata({ artist: 'Single artist' }).artists, ['Single artist'])
  assert.deepEqual(result.chapters, [
    { startSeconds: 0, endSeconds: 10, title: 'Intro' },
    { startSeconds: 10, endSeconds: 20, title: 'Part one' },
    { startSeconds: 20, endSeconds: 30, title: 'Outro' }
  ])
  assert.deepEqual(mapExternalPlaybackMetadata({
    chapters: [{ start_time: 5, title: 'Only chapter' }]
  }).chapters, [{ startSeconds: 5, endSeconds: null, title: 'Only chapter' }])
  assert.deepEqual(mapExternalPlaybackMetadata({
    duration: 30,
    chapters: [{ start_time: 5, title: 'Valid' }, { start_time: -1, title: 'Invalid' }]
  }).chapters, [{ startSeconds: 5, endSeconds: 30, title: 'Valid' }])
})

test('caption mapping distinguishes authored and automatic tracks', () => {
  const requested = {
    en: { ext: 'vtt', url: 'https://example.test/en.vtt' },
    de: { ext: 'srt', url: 'https://example.test/de.srt' },
    fr: { ext: 'vtt', url: 'https://example.test/fr.vtt' }
  }
  const { captions } = mapPlaybackCaptions(requested, {
    en: [{ ext: 'vtt', url: 'https://example.test/en.vtt' }],
    de: [{ ext: 'srt', url: 'https://example.test/de.srt' }]
  })
  assert.equal(captions.find(caption => caption.language === 'en').isAutoGenerated, false)
  assert.equal(captions.find(caption => caption.language === 'de').isAutoGenerated, false)
  assert.equal(captions.find(caption => caption.language === 'de').mimeType, 'text/srt')
  assert.equal(captions.find(caption => caption.language === 'fr').isAutoGenerated, true)
  const http = { en: { ext: 'vtt', url: 'http://example.test/en.vtt' } }
  assert.equal(mapPlaybackCaptions(http).captions.length, 0)
  assert.equal(mapPlaybackCaptions(http, null, true).captions.length, 1)
  const proxied = { en: { ext: 'vtt', url: 'capacitor://localhost/_opentubex_media/caption' } }
  assert.equal(mapPlaybackCaptions(proxied, null, true).captions[0].url, proxied.en.url)
  assert.equal(mapPlaybackCaptions(proxied).captions.length, 0)
})

test('caption mapping rejects inherited MIME lookup keys', () => {
  const captions = mapPlaybackCaptions({
    en: { ext: 'constructor', url: 'https://example.test/caption' },
    fr: { ext: 'toString', url: 'https://example.test/caption' }
  })
  assert.deepEqual(captions, { captions: [], captionTranslations: [] })
})

test('download phase hooks keep real downloads enabled and override custom progress templates', () => {
  const { args } = buildYtDlpDownloadArguments({
    videoId, mode: 'video', customArgs: '--progress-template "download:custom"'
  })
  assert.ok(args.includes('--no-simulate'))
  assert.ok(args.some(arg => arg.startsWith('video:__OPENTUBEX_PREPARING__:')))
  const templates = args.flatMap((arg, index) => arg === '--progress-template' ? [args[index + 1]] : [])
  assert.match(templates.at(-2), /^download:__OPENTUBEX_DOWNLOAD__:%\(progress.status\)s/)
  assert.equal(templates.at(-1), 'postprocess:__OPENTUBEX_PROCESSING__:%(progress.postprocessor)s\t%(progress.status)s\t%(progress.percent|)s')
})

test('Android and iOS check custom arguments against the same options as desktop', () => {
  const nativeLists = {
    'android/app/src/main/java/org/opentubex/app/YtDlpArguments.java': /(DENIED_CUSTOM_ARGS|ALLOWED_PREFIXES) = asList\(([^)]*)\)|(DENIED_SHORT_ARGS|SHORT_ARGS_WITH_VALUES|EMBEDDED_SUBTITLES_COMPAT_OPTION) = "([^"]*)"/g,
    'ios/App/App/opentubex_ios_ytdlp.py': /_(DENIED_CUSTOM_ARGS|ALLOWED_PREFIXES) = \(([^)]*)\)|_(DENIED_SHORT_ARGS|SHORT_ARGS_WITH_VALUES|EMBEDDED_SUBTITLES_COMPAT_OPTION) = '([^']*)'/g
  }
  // The native checks also accept the compatibility option that embedded subtitles add
  const expected = { DENIED_CUSTOM_ARGS, ALLOWED_PREFIXES, DENIED_SHORT_ARGS, SHORT_ARGS_WITH_VALUES, EMBEDDED_SUBTITLES_COMPAT_OPTION }
  for (const [file, pattern] of Object.entries(nativeLists)) {
    const lists = {}
    for (const match of readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').matchAll(pattern)) {
      if (match[1]) lists[match[1]] = [...match[2].matchAll(/["']([^"']+)["']/g)].map(item => item[1])
      else lists[match[3]] = match[4]
    }
    assert.deepEqual(lists, expected, file)
  }
})
