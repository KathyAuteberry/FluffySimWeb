#!/usr/bin/env bash
# Extracts everything FRU Crystallize Time draws from the local game install into
# web/public/assets. The output is Square Enix's data: it stays on this machine (gitignored).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
dotnet build "$root/tools/Extract/Extract.csproj" -c Debug -nologo -v q
run() { dotnet run --project "$root/tools/Extract/Extract.csproj" -c Debug --no-build -- "$@"; }
run icons
run arena 1238 --center 100,100 --radius 45
# Usurper, Oracle, Gaia, the drachen and other FRU P4 actors; hourglass/fragment helpers are invisible.
run bnpc 17833,17835,17836,17837,17838,17839,17841,17844,17845,17846,17848,17849
run human 19,20,21,22,23,24,25,27,28,30,31,32,33,34,35,36,37,38,39,40,41,42
