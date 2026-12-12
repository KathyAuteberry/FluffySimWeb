#!/usr/bin/env bash
# Runs FluffySim's scenarios headless (tools/Dump) to learn which game assets they use, then
# extracts those from the local game install into web/public/assets. The output is Square Enix's
# data: it stays on this machine (gitignored).
#
#   tools/extract.sh [scenario filter]    default: FRU Crystallize Time; "" for every scenario
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
filter="${1-Futures Rewritten (Ultimate) — P4 Crystallize Time}"
dump="$root/web/public/data/dump"
dotnet build "$root/tools/Dump/Dump.csproj" -c Debug -nologo -v q
dotnet build "$root/tools/Extract/Extract.csproj" -c Debug -nologo -v q
dotnet "$root/tools/Dump/bin/Debug/net10.0/FluffySim.Dump.dll" --out "$dump" ${filter:+--filter "$filter"}
dotnet run --project "$root/tools/Extract/Extract.csproj" -c Debug --no-build -- dump "$dump" ${filter:+--filter "$filter"}
