#!/usr/bin/env bash
# Installs the static FFmpeg build the desktop app downloads, pinned with its
# checksum in src/main/ffmpegBuilds.json, and adds it to the job's PATH.
# Hosted runners' Ubuntu mirrors are sometimes slow enough that installing
# ffmpeg and its 80 dependencies with apt outlasts the job's timeout.
set -euo pipefail

case "$(uname -m)" in
  x86_64) key=linux-x64 ;;
  aarch64) key=linux-arm64 ;;
  *) echo "::error::No pinned FFmpeg build for $(uname -m)." >&2; exit 1 ;;
esac

builds="$(dirname "$0")/../../src/main/ffmpegBuilds.json"
directory="${RUNNER_TEMP:?}/ffmpeg"
mkdir -p "$directory"

for binary in ffmpeg ffprobe; do
  url="$(jq --raw-output --arg key "$key" --arg binary "$binary" '.[$key][$binary].url' "$builds")"
  sha256="$(jq --raw-output --arg key "$key" --arg binary "$binary" '.[$key][$binary].sha256' "$builds")"
  curl --fail --silent --show-error --location --retry 3 --output "$directory/$binary.zip" "$url"
  sha256sum --check --strict --quiet <<< "$sha256  $directory/$binary.zip"
  unzip -o -q "$directory/$binary.zip" "$binary" -d "$directory"
  rm "$directory/$binary.zip"
  chmod +x "$directory/$binary"
done

echo "$directory" >> "${GITHUB_PATH:?}"
"$directory/ffmpeg" -hide_banner -version | sed -n 1p
