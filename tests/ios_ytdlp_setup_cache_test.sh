#!/usr/bin/env bash
set -euo pipefail

fixture="$(mktemp -d)"
trap 'rm -rf "$fixture"' EXIT
mkdir -p "$fixture/_scripts/ios" "$fixture/bin" \
  "$fixture/ios/App/Python.xcframework" \
  "$fixture/ios/App/python-packages/yt_dlp" \
  "$fixture/ios/App/python-packages/yt_dlp_ejs" \
  "$fixture/ios/App/python-packages/yt_dlp_plugins/extractor"
cp "$(dirname "$0")/../_scripts/ios/setupYtDlp.sh" "$fixture/_scripts/ios/setupYtDlp.sh"
cp "$(dirname "$0")/../_scripts/ios/ytDlpWebkitNavigation.patch" "$fixture/_scripts/ios/"
eval "$(grep '^release_tag=' "$fixture/_scripts/ios/setupYtDlp.sh")"
export release_tag
printf '%s' "$release_tag" > "$fixture/ios/App/Python.xcframework/.opentubex-release-tag"
touch "$fixture/ios/App/python-packages/yt_dlp_plugins/extractor/webkit_jsi.py"
printf 'obsolete pins' > "$fixture/ios/App/python-packages/.pins"

cat > "$fixture/bin/python3" <<'PYTHON'
#!/usr/bin/env bash
if [[ "$1" == '-m' ]]; then
  printf 'download\n' >> "$IOS_SETUP_TEST_CALLS"
else
  mkdir -p "$3/yt_dlp" "$3/yt_dlp_ejs" "$3/yt_dlp_plugins/extractor" "$3/certifi" "$3/mutagen"
  touch "$3/yt_dlp_plugins/extractor/webkit_jsi.py"
  touch "$3/certifi/cacert.pem"
fi
PYTHON
chmod +x "$fixture/bin/python3"

cat > "$fixture/bin/patch" <<'PATCH'
#!/usr/bin/env bash
cat > /dev/null
PATCH
chmod +x "$fixture/bin/patch"

export IOS_SETUP_TEST_CALLS="$fixture/calls"
PATH="$fixture/bin:$PATH" bash "$fixture/_scripts/ios/setupYtDlp.sh"
[[ "$(cat "$IOS_SETUP_TEST_CALLS")" == download ]]
patch_sha="$(shasum -a 256 "$fixture/_scripts/ios/ytDlpWebkitNavigation.patch" | cut -d' ' -f1)"
eval "$(grep '^pins=' "$fixture/_scripts/ios/setupYtDlp.sh")"
# shellcheck disable=SC2154 # The eval above defines pins
[[ "$(cat "$fixture/ios/App/python-packages/.pins")" == "${pins[*]} $patch_sha" ]]
[[ -f "$fixture/ios/App/python-packages/certifi/cacert.pem" ]]
PATH="$fixture/bin:$PATH" bash "$fixture/_scripts/ios/setupYtDlp.sh"
[[ "$(wc -l < "$IOS_SETUP_TEST_CALLS")" == 1 ]]
rm "$fixture/ios/App/python-packages/certifi/cacert.pem"
PATH="$fixture/bin:$PATH" bash "$fixture/_scripts/ios/setupYtDlp.sh"
[[ "$(wc -l < "$IOS_SETUP_TEST_CALLS")" == 2 ]]
[[ -f "$fixture/ios/App/python-packages/certifi/cacert.pem" ]]

cat > "$fixture/bin/gh" <<'GH'
#!/usr/bin/env bash
printf 'release\n' >> "$IOS_SETUP_TEST_CALLS"
while [[ "$1" != '--dir' ]]; do shift; done
mkdir -p "$2/archive/Python.xcframework"
printf 'fixture' > "$2/archive/Python.xcframework/Info.plist"
tar -czf "$2/Python-${release_tag%-*}-iOS-support.${release_tag#*-}.tar.gz" -C "$2/archive" Python.xcframework
GH
chmod +x "$fixture/bin/gh"
printf 'obsolete release' > "$fixture/ios/App/Python.xcframework/.opentubex-release-tag"
PATH="$fixture/bin:$PATH" bash "$fixture/_scripts/ios/setupYtDlp.sh"
[[ "$(cat "$fixture/ios/App/Python.xcframework/.opentubex-release-tag")" == "$release_tag" ]]
[[ "$(wc -l < "$IOS_SETUP_TEST_CALLS")" == 3 ]]
rm -r "$fixture/ios/App/python-packages/mutagen"
PATH="$fixture/bin:$PATH" bash "$fixture/_scripts/ios/setupYtDlp.sh"
[[ "$(wc -l < "$IOS_SETUP_TEST_CALLS")" == 4 ]]
[[ -d "$fixture/ios/App/python-packages/mutagen" ]]
