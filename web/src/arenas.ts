// Which layout layer sets each phase has active. The client gets these from the server, not from
// game files, so they are inferred from which sets each phase's own layers name.
// They only decide layers outside map-effect groups. P4 matches a retail capture; the other
// phases are UNVERIFIED.
const ACTIVE_LAYER_SETS: Record<number, Record<string, number[]>> = {
  1238: { P1: [0], P2: [2], P3: [1, 9, 15, 18], P4: [1, 11], P5: [6] },
};

// Layers that name no layer set are always active in the layout, yet some belong to another
// phase's look (the flower field under Futures Rewritten's last phase). UNVERIFIED, as above.
const HIDDEN_OUTSIDE: Record<number, { layer: string; phases: string[] }[]> = {
  1238: [{ layer: '_a8_', phases: ['P5'] }, { layer: 'bg_08', phases: ['P5'] },
    // White rays across the whole sky, absent from a recording of P4.
    { layer: 'n4gw02lit1', phases: ['', 'I1', 'P1', 'P2', 'P3', 'P5'] }],
};

// Pieces no phase shows. UNVERIFIED: Unending Coil's red blade, as wide as Nael, stands in the middle of the floor
// where the party and the boss fight. Its shared group likely brings it down at a cutscene; no packet names it.
export const NEVER_SHOWN: Record<number, RegExp> = { 733: /f1b4_q2_swod1/ };

// Layers named after a boss belong to its phase alone; without this every phase's floor, sky and lights
// show at once. Read from the names, UNVERIFIED against the game. Layers of the cutscenes never show.
// Dragonsong's names count stages rather than phases, and Dancing Mad's phases are numbered unlike the
// fight's own, so both stay as they are.
const PHASE_LAYERS: Record<number, { layer: RegExp; phases: RegExp }[]> = {
  1238: [ // Futures Rewritten: the first floor, by the layers FluffySim's own scenarios hold (FruZone.cs) and the older ones don't
    { layer: /^[a-z]+2866(?:0\d|1[0-2]|23)/, phases: /^$|I1|P1/ },
  ],
  733: [ // Unending Coil
    { layer: /Boss1/, phases: /Twintania/ }, { layer: /Boss2/, phases: /Nael/ }, { layer: /Boss3/, phases: /I1|P3|P4|P5/ },
  ],
  777: [ // Weapon's Refrain; shp18b is the airship of its opening
    { layer: /shp18b/, phases: /(?!)/ },
    { layer: /garuda/i, phases: /P1/ }, { layer: /iflyte/, phases: /I1|P2/ }, { layer: /taitan|titan/, phases: /P3/ }, { layer: /ultima/, phases: /^$|P4/ },
  ],
  887: [ // Epic of Alexander
    { layer: /boss1/, phases: /P1|I1/ }, { layer: /boss2/, phases: /P2|I2/ }, { layer: /boss3/, phases: /P3/ }, { layer: /boss4/, phases: /P4/ },
  ],
  1122: [ // Omega Protocol
    { layer: /cut_/, phases: /(?!)/ },
    { layer: /p1_/, phases: /P1/ }, { layer: /p2_/, phases: /P2/ }, { layer: /p3_/, phases: /P3/ }, { layer: /p4_/, phases: /P4/ },
    { layer: /p5_/, phases: /P5/ }, { layer: /p7_/, phases: /P6/ },
  ],
};

export function otherPhase(territory: number, phase: string | undefined, layerName: string): boolean {
  const rule = PHASE_LAYERS[territory]?.find((r) => r.layer.test(layerName));
  return !!rule && !rule.phases.test(phase ?? '');
}

export function activeLayerSets(territory: number, phase: string | undefined): Set<number> | null {
  const sets = ACTIVE_LAYER_SETS[territory]?.[phase ?? ''];
  return sets ? new Set(sets) : null;
}

export function hiddenWithoutSet(territory: number, phase: string | undefined, layerName: string): boolean {
  return (HIDDEN_OUTSIDE[territory] ?? []).some((h) => layerName.includes(h.layer) && !h.phases.includes(phase ?? ''));
}
