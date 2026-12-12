#!/usr/bin/env bash
# Builds the .NET WebAssembly sim (Debug) and copies its _framework into web/public.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
dotnet build "$root/sim/FluffySim.Web.Sim/FluffySim.Web.Sim.csproj" -c Debug -nologo -v q "$@"
out="$root/sim/FluffySim.Web.Sim/bin/Debug/net10.0/wwwroot/_framework"
# In place, so a running Vite dev server keeps serving the folder.
mkdir -p "$root/web/public/_framework"
rsync -a --delete "$out/" "$root/web/public/_framework/"
echo "synced $(ls "$root/web/public/_framework" | wc -l) files into web/public/_framework"
