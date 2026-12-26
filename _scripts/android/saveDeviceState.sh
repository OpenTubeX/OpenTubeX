#!/bin/sh
# Saves the device state with the test reports when the emulator still runs,
# since a stalled test never gets its own logcat.
timeout 10 adb get-state || exit 0
out=android/app/build/outputs/androidTest-results/connected/device
mkdir -p "$out"
timeout 60 adb logcat -d -b main,system,crash > "$out/logcat.txt"
timeout 60 adb shell dumpsys activity activities > "$out/activities.txt"
timeout 60 adb shell dumpsys window windows > "$out/windows.txt"
timeout 60 adb shell ps -A -o PID,PPID,STAT,WCHAN,TIME,NAME > "$out/processes.txt"
exit 0
