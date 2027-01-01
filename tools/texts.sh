#!/usr/bin/env bash
# Plays every fight of the public version headless (tools/Texts), with every strat and from every seat, and
# collects all FluffySim says into web/public/data/texts.json: web/japanese.test.mjs looks there for what has no
# translation. It holds names of the game's, so it stays on this machine (gitignored).
#
#   tools/texts.sh [seeds] [processes]    default: 4 and 8, a few minutes
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
seeds="${1:-4}" parts="${2:-8}"
dotnet build "$root/tools/Texts/Texts.csproj" -c Debug -nologo -v q
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
pids=()
for ((i = 0; i < parts; i++)); do
  dotnet "$root/tools/Texts/bin/Debug/net10.0/FluffySim.Texts.dll" --out "$work/$i.json" --part "$i/$parts" --seeds "$seeds" > "$work/$i.log" 2>&1 &
  pids+=($!)
done
for i in "${!pids[@]}"; do wait "${pids[$i]}" || { tail -20 "$work/$i.log" >&2; exit 1; }; done
node -e '
const { readFileSync, writeFileSync } = require("node:fs"), [to, ...from] = process.argv.slice(1), all = {};
for (const f of from) for (const [kind, texts] of Object.entries(JSON.parse(readFileSync(f, "utf8")))) all[kind] = { ...texts, ...all[kind] };
writeFileSync(to, JSON.stringify(all));
console.log(`${Object.values(all).reduce((n, t) => n + Object.keys(t).length, 0)} texts → ${to}`);
' "$root/web/public/data/texts.json" "$work"/*.json
