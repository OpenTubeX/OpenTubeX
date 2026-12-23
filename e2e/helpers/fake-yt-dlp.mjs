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
