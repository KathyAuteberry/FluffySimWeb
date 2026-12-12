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
  1238: [{ layer: '_a8_', phases: ['P5'] }, { layer: 'bg_08', phases: ['P5'] }],
};

export function activeLayerSets(territory: number, phase: string | undefined): Set<number> | null {
  const sets = ACTIVE_LAYER_SETS[territory]?.[phase ?? ''];
  return sets ? new Set(sets) : null;
}

export function hiddenWithoutSet(territory: number, phase: string | undefined, layerName: string): boolean {
  return (HIDDEN_OUTSIDE[territory] ?? []).some((h) => layerName.includes(h.layer) && !h.phases.includes(phase ?? ''));
}
