// Pieces no phase shows. UNVERIFIED: Unending Coil's red blade, as wide as Nael, stands in the middle of the floor
// where the party and the boss fight. Its shared group likely brings it down at a cutscene; no packet names it.
// Omega Protocol's cutscene layers hold floors and lamps of their own, under the same weathers as the fight's.
export const NEVER_SHOWN: Record<number, RegExp> = { 733: /f1b4_q2_swod1/, 1122: /^\w*?\d+:?cut_/ };

// UNVERIFIED: pieces the weather table hides and recordings show, by territory and weather: the fog under Dragonsong's bridge.
export const SHOWN_TOO: Record<string, RegExp> = { '968 2': /_vfog1/ };

// Layers named after a boss belong to its phase alone; without this every phase's floor, sky and lights
// show at once. Read from the names, UNVERIFIED against the game.
// Dragonsong's names count stages rather than phases, so it has no rules here: its weathers tell its phases apart.
// Where the extracted weather table names a piece, that decides instead.
const PHASE_LAYERS: Record<number, { layer: RegExp; phases: RegExp }[]> = {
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
    { layer: /p1_/, phases: /P1/ }, { layer: /p2_/, phases: /P2/ }, { layer: /p3_/, phases: /P3/ }, { layer: /p4_/, phases: /P4/ },
    { layer: /p5_/, phases: /P5/ }, { layer: /p7_/, phases: /P6/ },
  ],
};

export function otherPhase(territory: number, phase: string | undefined, layerName: string): boolean {
  const rule = PHASE_LAYERS[territory]?.find((r) => r.layer.test(layerName));
  return !!rule && !rule.phases.test(phase ?? '');
}

// The weathers a phase goes through, to read its pieces ahead of a fight nobody rehearsed.
const PHASE_WEATHERS: Record<number, Record<string, number[]>> = {
  968: {
    'P1 The Holy See': [2], 'P2 King Thordan': [45], 'P3 Nidhogg': [66], 'P4 Eyes': [3, 2], 'P5 Alternate Thordan': [46],
    'P6 Double Dragons': [3], 'P7 Dragon-king Thordan': [47],
  },
  1238: { P1: [2], P2: [35], P3: [105, 106], P4: [105, 106], P5: [108] },
  1363: { P1: [78], P2: [79, 89], P3: [174], P4: [174], P5: [175] },
};

export function phaseWeathers(territory: number, phase: string | undefined): number[] {
  return PHASE_WEATHERS[territory]?.[phase ?? ''] ?? [];
}
