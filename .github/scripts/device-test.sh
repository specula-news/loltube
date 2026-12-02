#!/usr/bin/env bash
# Installs an APK on the running Android emulator, opens Loltube and records what happened:
# whether it is still running after 40 seconds, a screenshot, and any crash in the log.
#   device-test.sh <apk> <output folder>
set -u
apk="$1"
out="$2"
mkdir -p "$out"

adb uninstall app.loltube.tv >/dev/null 2>&1 || true
adb install -r "$apk" >"$out/install.txt" 2>&1
adb logcat -c || true
adb shell am start -W -n app.loltube.tv/.MainActivity --ez loltube.debug true >"$out/start.txt" 2>&1
sleep 40

pid="$(adb shell pidof app.loltube.tv 2>/dev/null | tr -d '\r')"
top="$(adb shell dumpsys activity activities 2>/dev/null | grep -m1 -E 'mResumedActivity|topResumedActivity' | tr -d '\r')"
{
  echo "apk: $(basename "$apk")"
  echo "android: $(adb shell getprop ro.build.version.release | tr -d '\r') (API $(adb shell getprop ro.build.version.sdk | tr -d '\r'))"
  echo "webview: $(adb shell dumpsys package com.google.android.webview 2>/dev/null | grep -m1 versionName | tr -d '\r ')"
  echo "running: ${pid:-no}"
  echo "top: $top"
} >"$out/result.txt"

adb exec-out screencap -p >"$out/screen.png" 2>/dev/null || true
adb logcat -d -b crash >"$out/crash.txt" 2>&1 || true
# Why Android ended the app, if it did (low memory, crash, killed…), Android 11+.
adb shell dumpsys activity exit-info app.loltube.tv >"$out/exit-info.txt" 2>&1 || true
adb logcat -d -v brief AndroidRuntime:E ActivityManager:I lowmemorykiller:I lmkd:I chromium:I cr_Console:V '*:S' >"$out/logcat.txt" 2>&1 || true
# A look inside the real YouTube page (needs the loltube.debug start flag, v1.0.3+).
if [ -n "$pid" ]; then
  adb forward tcp:9222 "localabstract:webview_devtools_remote_$pid" >/dev/null 2>&1 \
    && python3 .github/scripts/probe.py >"$out/probe.json" 2>"$out/probe-error.txt" || true
  adb forward --remove tcp:9222 >/dev/null 2>&1 || true
fi
# Loltube Home on this screen (the green button), whatever YouTube shows first.
adb shell input keyevent 183
sleep 5
adb exec-out screencap -p >"$out/home-green.png" 2>/dev/null || true
cat "$out/result.txt"
head -40 "$out/crash.txt" || true
