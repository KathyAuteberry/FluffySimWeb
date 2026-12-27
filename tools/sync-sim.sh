#!/usr/bin/env bash
# Builds the .NET WebAssembly sim (Debug) and copies its _framework into web/public.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
project="$root/sim/FluffySim.Web.Sim/FluffySim.Web.Sim.csproj"
# Which FluffySim goes in, asked before the build and again after it (web/origin.mjs).
fluffysim="$(dotnet msbuild "$project" -getProperty:FluffySimDir "$@")"
before="$(node "$root/web/origin.mjs" "$fluffysim")"
dotnet build "$project" -c Debug -nologo -v q "$@"
out="$root/sim/FluffySim.Web.Sim/bin/Debug/net10.0/wwwroot/_framework"
# In place, so a running Vite dev server keeps serving the folder.
mkdir -p "$root/web/public/_framework"
rsync -a --delete "$out/" "$root/web/public/_framework/"
node "$root/web/origin.mjs" "$fluffysim" "$root/web/public/_framework/origin.json"
[ "$before" = "$(cat "$root/web/public/_framework/origin.json")" ] || { echo "FluffySim changed during the build: run again." >&2; rm "$root/web/public/_framework/origin.json"; exit 1; }
echo "synced $(ls "$root/web/public/_framework" | wc -l) files into web/public/_framework"
