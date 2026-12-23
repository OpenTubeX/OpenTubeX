#!/usr/bin/env bash
set -euo pipefail

packages="$CODESIGNING_FOLDER_PATH/python-packages"
mkdir -p "$packages"
rsync -a --delete --exclude '__pycache__/' --exclude '*.pyc' "$PROJECT_DIR/python-packages/" "$packages/"
cp "$PROJECT_DIR/App/opentubex_ios_ytdlp.py" "$packages/"
cp "$PROJECT_DIR/App/opentubex_ios_ffmpeg.py" "$packages/"
cp "$PROJECT_DIR/../../src/ytDlpPlugins/opentubex_caption_translation.py" "$packages/"

# The unsigned IPA and simulator still need loadable extension frameworks.
if [[ -z "${EXPANDED_CODE_SIGN_IDENTITY:-}" ]]; then
  export EXPANDED_CODE_SIGN_IDENTITY=-
  export EXPANDED_CODE_SIGN_IDENTITY_NAME='Ad Hoc'
fi

# shellcheck source=/dev/null # Part of the downloaded Python.xcframework
source "$PROJECT_DIR/Python.xcframework/build/utils.sh"
install_stdlib Python.xcframework
python_lib="$(find "$CODESIGNING_FOLDER_PATH/python/lib" -maxdepth 1 -type d -name 'python3.*' -print -quit)"
if [[ -z "$python_lib" ]]; then
  echo "No python3.* directory in $CODESIGNING_FOLDER_PATH/python/lib" >&2
  exit 1
fi
python_version="${python_lib##*/}"
process_dylibs Python.xcframework "python/lib/$python_version/lib-dynload"
process_dylibs Python.xcframework python-packages
