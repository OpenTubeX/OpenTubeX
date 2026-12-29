#!/usr/bin/env bash
# Runs xcodebuild with the given arguments, and runs it again when it could not
# fetch the Swift packages, since runners sometimes fail to reach github.com.
set -euo pipefail

log="${RUNNER_TEMP:?}/xcodebuild-retry.log"
for attempt in 1 2 3; do
  status=0
  xcodebuild "$@" 2>&1 | tee "$log" || status=$?
  if (( status == 0 || attempt == 3 )) || ! grep -q 'Could not resolve package dependencies' "$log"; then
    exit "$status"
  fi
  echo "::warning::xcodebuild could not fetch the Swift packages, so it runs once more."
  sleep $(( attempt * 30 ))
done
