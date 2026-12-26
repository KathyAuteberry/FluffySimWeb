#!/usr/bin/env bash
# Runs FluffySim's scenarios headless (tools/Dump) to learn which game assets they use, then
# extracts those from the local game install into web/public/assets. The output is Square Enix's
# data: it stays on this machine (gitignored).
#
#   tools/extract.sh [scenario filter]    default: FRU Crystallize Time; "" for every scenario
#
# Every scenario takes about half an hour: each is played with 41 seeds, since another seed can deal out
# mechanics whose effects the first never shows.
# Only a run for every scenario writes web/public/data/needs.json, the list a build ships.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
filter="${1-Futures Rewritten (Ultimate) — P4 Crystallize Time}"
dump="$root/web/public/data/dump"
dotnet build "$root/tools/Dump/Dump.csproj" -c Debug -nologo -v q
dotnet build "$root/tools/Extract/Extract.csproj" -c Debug -nologo -v q
play() { dotnet "$root/tools/Dump/bin/Debug/net10.0/FluffySim.Dump.dll" --out "$dump" ${filter:+--filter "$filter"} "$@"; }
play --seed 7
# A few seeds at a time: memory piles up over the runs of one process.
if [ -z "$filter" ]; then for from in 8 16 24 32 40; do play --seed "$from" --seeds 8 --add; done; fi
dotnet run --project "$root/tools/Extract/Extract.csproj" -c Debug --no-build -- dump "$dump" ${filter:+--filter "$filter"}
