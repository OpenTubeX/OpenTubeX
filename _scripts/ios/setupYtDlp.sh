#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
runtime="$root/ios/App/Python.xcframework"
packages="$root/ios/App/python-packages"
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
release_tag=3.14-b15
runtime_stamp="$runtime/.opentubex-release-tag"
pins=('yt-dlp==2026.12.12' 'yt-dlp-ejs==0.9.0' 'yt-dlp-apple-webkit-jsi==0.1.1' 'certifi==2026.11.20' 'mutagen==1.48.1')
package_stamp="$packages/.pins"
webkit_patch="$root/_scripts/ios/ytDlpWebkitNavigation.patch"
package_version="${pins[*]} $(shasum -a 256 "$webkit_patch" | cut -d' ' -f1)"

if [[ ! -d "$runtime" || "$(cat "$runtime_stamp" 2>/dev/null || true)" != "$release_tag" ]]; then
  archive="Python-${release_tag%-*}-iOS-support.${release_tag#*-}.tar.gz"
  # CI runners sometimes fail to connect to api.github.com for a moment.
  for attempt in 1 2 3; do
    gh release download "$release_tag" --repo beeware/Python-Apple-support \
      --pattern "$archive" --dir "$scratch" --clobber && break
    (( attempt < 3 )) || exit 1
    sleep $(( attempt * 10 ))
  done
  tar -xzf "$scratch/$archive" -C "$scratch"
  rm -rf "$runtime"
  mv "$scratch/Python.xcframework" "$runtime"
  printf '%s' "$release_tag" > "$runtime_stamp"
fi

if [[ "$(cat "$package_stamp" 2>/dev/null || true)" != "$package_version" ||
      ! -d "$packages/yt_dlp" || ! -d "$packages/yt_dlp_ejs" ||
      ! -f "$packages/yt_dlp_plugins/extractor/webkit_jsi.py" ||
      ! -f "$packages/certifi/cacert.pem" || ! -d "$packages/mutagen" ]]; then
  python3 -m pip download --python-version 3.14 --only-binary=:all: --no-deps --dest "$scratch" "${pins[@]}"
  rm -rf "$packages"
  mkdir -p "$packages"
  python3 - "$scratch" "$packages" <<'PY'
from pathlib import Path
from zipfile import ZipFile
import sys

for wheel in Path(sys.argv[1]).glob('*.whl'):
    with ZipFile(wheel) as archive:
        archive.extractall(sys.argv[2])
PY
  patch -d "$packages" -p1 < "$webkit_patch"
  printf '%s' "$package_version" > "$package_stamp"
fi
