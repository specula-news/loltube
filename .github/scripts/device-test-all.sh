#!/usr/bin/env bash
# Runs device-test.sh for the newest release and (when present) the first release, v1.0.1.
#   device-test-all.sh <device name>
set -u
name="$1"
dest="docs/device-test/$name"
rm -rf "$dest"
for kind in new old; do
  apk="$(ls apk/$kind/*.apk 2>/dev/null | head -1)"
  [ -n "$apk" ] || continue
  bash .github/scripts/device-test.sh "$apk" "$dest/$kind"
done
