#!/usr/bin/env bash
# Save a screenshot of the connected phone into docs/screenshots/<name>.png
#   scripts/screenshot.sh monthly
# Use demo data only (see README → Screenshots): screenshots go into a public repo.
set -euo pipefail
name="${1:?usage: scripts/screenshot.sh <name>}"
adb="${ANDROID_HOME:-$HOME/Android/Sdk}/platform-tools/adb"
out="$(dirname "$0")/../docs/screenshots/$name.png"
"$adb" exec-out screencap -p > "$out"
echo "Saved $out"
