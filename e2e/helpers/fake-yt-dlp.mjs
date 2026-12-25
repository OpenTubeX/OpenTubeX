import { writeFile } from 'node:fs/promises'
import path from 'node:path'

import { choosePickerPaths, test } from './app.mjs'

/**
 * Shell lines for fake yt-dlp scripts that set `$file_prefix` and
 * `$metadata_prefix` to the file and metadata line prefixes of their `--print`
 * arguments. Each download prints those lines with a token of its own, and
 * ignores lines without it.
 */
/* eslint-disable no-template-curly-in-string -- shell parameter expansions */
export const READ_YT_DLP_LINE_PREFIXES = [
  'file_prefix=; metadata_prefix=',
  'for arg in "$@"; do',
  '  case "$arg" in',
  '    *__OPENTUBEX_FILE_*) rest="${arg#*__OPENTUBEX_FILE_}"; file_prefix="__OPENTUBEX_FILE_${rest%%__:*}__:" ;;',
  '    *__OPENTUBEX_METADATA_*) rest="${arg#*__OPENTUBEX_METADATA_}"; metadata_prefix="__OPENTUBEX_METADATA_${rest%%__:*}__:" ;;',
  '  esac',
  'done',
]

let fakes = 0

/**
 * Writes a fake yt-dlp with version 2026.08.19 and returns its path.
 * @param {{ userDataDir: string }} app
 * @param {string | string[]} script the output to print, or the shell lines to run
 */
export async function writeFakeYtDlp(app, script) {
  test.skip(process.platform === 'win32', 'The fake yt-dlp executable uses a POSIX shell')
  const executable = path.join(app.userDataDir, `fake-yt-dlp-${++fakes}.sh`)
  await writeFile(executable, [
    '#!/bin/sh',
    'if [ "$1" = "--version" ]; then echo 2026.08.19; exit; fi',
    ...(typeof script === 'string' ? [`printf '%s\\n' '${script}'`] : script),
  ].join('\n'), { mode: 0o755 })
  return executable
}

/**
 * Writes a fake yt-dlp and selects it.
 * @param {Parameters<typeof choosePickerPaths>[2]} [paths] other paths to select
 */
export async function installFakeYtDlp(app, page, script, paths = {}) {
  await choosePickerPaths(app, page, { ytDlpPath: await writeFakeYtDlp(app, script), ...paths })
}
