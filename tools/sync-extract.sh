#!/usr/bin/env bash
# Builds the browser extractor (Debug) and copies its _framework into web/public/extract.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
dotnet build "$root/tools/ExtractWeb/ExtractWeb.csproj" -c Debug -nologo -v q "$@"
out="$root/tools/ExtractWeb/bin/Debug/net10.0/wwwroot/_framework"
mkdir -p "$root/web/public/extract/_framework"
rsync -a --delete "$out/" "$root/web/public/extract/_framework/"
echo "synced $(ls "$root/web/public/extract/_framework" | wc -l) files into web/public/extract/_framework"
# Which source it was built from (web/ship.mjs compares).
(cd "$root/web" && node -e 'import("./ship.mjs").then((m) => console.log(m.extractorSource()))') > "$root/web/public/extract/source.txt"
