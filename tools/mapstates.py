#!/usr/bin/env python3
"""Which pieces of each map-effect shared group the client draws in each slot state.

Reads a FluffySim capture (`/fluffysim record`) of a retail pull and writes
web/public/data/mapstates-<territory>.json: {group: {state: [sub ids]}}, the most often seen
set of active background parts per state. The page reads the same table from the game's files
(tools/Extract/MapStates.cs); this one checks it.
The table holds layout instance ids only, nothing from the player or the party.
"""
import collections, gzip, json, pathlib, sys

def active_parts(inst, on, out):
    on = on and inst['IsActive']
    if inst['Type'] == 'BgPart' and on: out.append(inst['SubId'])
    for child in inst['Children']: active_parts(child, on, out)

def main(capture, territory):
    root = pathlib.Path(__file__).resolve().parent.parent
    slots = json.loads((root / f'web/public/assets/territory/{territory}/mapeffects.json').read_text())['slots']
    slot_of = {group: int(slot) for slot, group in slots.items()}
    seen = collections.defaultdict(collections.Counter)
    previous = {}
    with gzip.open(capture, 'rt') as f:
        for line in f:
            d = json.loads(line)
            if d['k'] != 'arena' or d['snapshot']['Game']['CurrentTerritoryTypeId'] != territory: continue
            snap = d['snapshot']
            state = {s['Index']: s['State'] for s in snap['MapSlots']}
            # Snapshots are taken as a state changes, when the client still shows the previous
            # state's pieces. 0 is the unset slot before the arena initialises, drawn as hidden.
            settled = {i: v for i, v in previous.items() if v != 0}
            previous = state
            for layer in snap['Layout']['Layers']:
                for inst in layer['Instances']:
                    slot = slot_of.get(inst['InstanceKey'])
                    if slot not in settled: continue
                    parts = []
                    active_parts(inst, True, parts)
                    seen[(inst['InstanceKey'], settled[slot])][tuple(sorted(parts))] += 1
    table = collections.defaultdict(dict)
    for (group, state), sets in sorted(seen.items()):
        table[str(group)][str(state)] = list(sets.most_common(1)[0][0])
    out = root / f'web/public/data/mapstates-{territory}.json'
    out.write_text(json.dumps(table, separators=(',', ':')))
    print(f'{out}: {len(table)} groups, {sum(len(v) for v in table.values())} states')

if __name__ == '__main__':
    main(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 1238)
