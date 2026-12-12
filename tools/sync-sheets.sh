#!/usr/bin/env bash
# Puts the game sheets the sim reads into web/public/data/sheets. Until tools/extract writes them
# from the local game install, they come from the FluffySim test suite's pinned
# xivapi/ffxiv-datamining download (run FluffySim's Debug tests once to fetch them).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
fluffy="${FLUFFYSIM_DIR:-$root/../FluffySim}"
src=$(ls -d "$fluffy"/tests/AnoMech.Tests/obj/datamining/*/ | head -1)
mkdir -p "$root/web/public/data/sheets"
cp "$src"*.csv "$root/web/public/data/sheets/"
echo "copied sheets from $src"
