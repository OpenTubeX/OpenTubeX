#!/bin/sh
# Prepares a CI emulator for the tests.
set -eu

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
if [ -z "$(adb shell getprop ro.hw_timeout_multiplier | tr -d '\r')" ]; then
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
fi

# On a slow emulator, the launcher's "isn't responding" dialog takes focus
# from the app, and notification banners cover it. Android reads the dialog
# setting on configuration changes only, so the font scale is changed and
# restored, each time waiting until the configuration shows it. Android writes
# each applied font scale back to the setting, and on a busy device writing
# back 1.01 can overwrite the restored 1.0, so the restore is repeated until it
# shows. FailureDiagnostics closes another app's dialog that still appears and
# logs whatever window held the screen when a test failed.
adb shell settings put global hide_error_dialogs 1
adb shell settings put secure anr_show_background 0
adb shell settings put global heads_up_notifications_enabled 0
adb shell wm density 280
adb shell wm size
adb shell settings put system font_scale 1.01
timeout 60 sh -c "until adb shell dumpsys activity activities | grep -q '{1.01 '; do sleep 1; done"
timeout 60 sh -c "until adb shell settings put system font_scale 1.0 && adb shell dumpsys activity activities | grep -q '{1.0 '; do sleep 1; done"
