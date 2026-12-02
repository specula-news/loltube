#!/usr/bin/env bash
# Opens a video in Loltube (as a YouTube link) once for each way Loltube can introduce itself to
# YouTube (user agents), and records whether the video really plays: screenshots, the video
# element's state twice ten seconds apart, and YouTube's error text if it shows one.
#   playback-test.sh <output folder>
set -u
out="$1"
video="${VIDEO:-aqz-KE-bpKQ}"
for ua in default tizen webos tizen-old ps4; do
  d="$out/$ua"
  mkdir -p "$d"
  adb shell am force-stop app.loltube.tv
  adb shell am start -W -a android.intent.action.VIEW -d "https://www.youtube.com/watch?v=$video" \
    -n app.loltube.tv/.MainActivity --ez loltube.debug true --es loltube.ua "$ua" >"$d/start.txt" 2>&1
  sleep 45
  adb exec-out screencap -p >"$d/screen.png" 2>/dev/null || true
  pid="$(adb shell pidof app.loltube.tv 2>/dev/null | tr -d '\r')"
  echo "running: ${pid:-no}" >"$d/result.txt"
  if [ -n "$pid" ]; then
    adb forward tcp:9222 "localabstract:webview_devtools_remote_$pid" >/dev/null 2>&1 \
      && python3 .github/scripts/probe.py --playback >"$d/playback.json" 2>"$d/probe-error.txt" || true
    # YouTube asked "who's watching?": answer it through Loltube's screen, look again.
    # (Tizen: the "Add account" tile, which should bring the sign-in code; the others: Watch as guest.)
    if grep -q '"ltScreen": true' "$d/playback.json" 2>/dev/null; then
      label="Watch as guest"
      [ "$ua" = "tizen" ] && label="Add account"
      python3 .github/scripts/probe.py --answer "$label" >"$d/answer.json" 2>>"$d/probe-error.txt" || true
      sleep 25
      adb exec-out screencap -p >"$d/screen-after.png" 2>/dev/null || true
      python3 .github/scripts/probe.py --playback >"$d/playback-after.json" 2>>"$d/probe-error.txt" || true
    fi
    adb forward --remove tcp:9222 >/dev/null 2>&1 || true
  fi
  echo "== $ua"
  head -c 600 "$d/playback.json" 2>/dev/null || true
  echo
done
adb shell am force-stop app.loltube.tv
