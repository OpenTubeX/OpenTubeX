#!/usr/bin/env bash
# Builds an Xcode scheme's tests and runs them on the booted simulator
# $SIMULATOR_ID. The simulators of hosted Intel runners sometimes never finish
# launching the test host, and xcodebuild then waits until the job times out.
# When no test suite starts in time, this restarts the simulator and runs the
# tests once more.
#
# Usage: xcodebuild-test.sh RESULT_BUNDLE BUILD_ARGUMENTS... [-- TEST_ARGUMENTS...]
set -euo pipefail

results=$1
shift
build=()
while (( $# )) && [ "$1" != -- ]; do
  build+=("$1")
  shift
done
(( $# )) && shift

# Installing and launching the test host takes about a minute.
launch_timeout=600
log="${RUNNER_TEMP:?}/xcodebuild-test.log"

bash "$(dirname "$0")/xcodebuild-retry.sh" "${build[@]}" build-for-testing

# Returns 124 when no test suite started in time.
run_tests() {
  rm -rf "$results" "$results.xcresult"
  : > "$log"
  xcodebuild "${build[@]}" -resultBundlePath "$results" "$@" test-without-building > >(tee "$log") 2>&1 &
  local pid=$! deadline=$(( SECONDS + launch_timeout ))
  until grep -q "^Test Suite '" "$log"; do
    kill -0 "$pid" 2> /dev/null || break
    if (( SECONDS >= deadline )); then
      kill "$pid"
      for _ in {1..12}; do
        kill -0 "$pid" 2> /dev/null || break
        sleep 5
      done
      kill -KILL "$pid" 2> /dev/null || true
      wait "$pid" || true
      return 124
    fi
    sleep 5
  done
  wait "$pid"
}

status=0
run_tests "$@" || status=$?
if (( status == 124 )); then
  echo "::warning::No test suite started within $(( launch_timeout / 60 )) minutes, so the simulator restarts and the tests run once more."
  xcrun simctl shutdown "$SIMULATOR_ID"
  xcrun simctl bootstatus "$SIMULATOR_ID" -b
  status=0
  run_tests "$@" || status=$?
  if (( status == 124 )); then
    echo "::error::No test suite started within $(( launch_timeout / 60 )) minutes after restarting the simulator either."
  fi
fi
exit "$status"
