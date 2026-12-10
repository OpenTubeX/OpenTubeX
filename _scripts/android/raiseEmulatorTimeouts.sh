#!/bin/sh
# Triples Android's hardware-dependent timeouts on the API 35 CI emulators, as
# AOSP's virtual devices and the API 37 image already do with the same
# property. With software rendering on a busy runner, a single frame can take
# more than five seconds. When that happens right after an activity is covered,
# for example while a test closes its ActivityScenario, the window can't
# confirm losing focus within the 5-second input timeout, and Android kills the
# instrumented process. Real hangs still fail after 15 seconds, and
# FailureDiagnostics logs stalls from two seconds on.
#
# Images that set the property keep their value. The emulator's -prop flag
# only sets qemu.* properties, so this sets the read-only property as root and
# restarts the framework to apply it. Android sets sys.boot_completed again
# once the restarted framework has booted.
set -eu

if [ -n "$(adb shell getprop ro.hw_timeout_multiplier | tr -d '\r')" ]; then
  exit 0
fi
timeout 60 sh -c 'until adb root; do sleep 2; done'
adb wait-for-device
timeout 30 sh -c 'until adb shell id | grep -q uid=0; do sleep 1; done'
adb shell 'setprop ro.hw_timeout_multiplier 3 && stop && setprop sys.boot_completed 0 && start'
# shellcheck disable=SC2016 # The inner shell expands it.
timeout 300 sh -c 'until [ "$(adb shell getprop sys.boot_completed | tr -d "\r")" = 1 ]; do sleep 2; done'
timeout 120 sh -c 'until adb shell dumpsys input | grep -q "dispatchingTimeout=15000ms"; do sleep 2; done'
timeout 60 sh -c 'until adb unroot; do sleep 2; done'
adb wait-for-device
timeout 30 sh -c 'until adb shell id | grep -q uid=2000; do sleep 1; done'
