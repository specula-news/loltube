#!/usr/bin/env bash
# Runs device-test.sh (start, Home) and playback-test.sh (does a video play?) for the newest release.
#   device-test-all.sh <device name>
set -u
name="$1"
dest="docs/device-test/$name"
rm -rf "$dest"
apk="$(ls apk/new/*.apk 2>/dev/null | head -1)"
[ -n "$apk" ] || exit 0
bash .github/scripts/device-test.sh "$apk" "$dest/new"
bash .github/scripts/playback-test.sh "$dest/playback"
