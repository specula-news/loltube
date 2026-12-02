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
adb shell am start -W -n app.loltube.tv/.MainActivity >"$out/start.txt" 2>&1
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
adb logcat -d -v brief AndroidRuntime:E ActivityManager:W chromium:I cr_Console:V '*:S' >"$out/logcat.txt" 2>&1 || true
cat "$out/result.txt"
head -40 "$out/crash.txt" || true
