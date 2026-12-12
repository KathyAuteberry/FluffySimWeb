// Which extracted layout layers to hide per territory and phase. Retail switches these with
// layer sets and map effects the sim drives natively; until those are modelled here, the
// arena's look per phase is a hand-picked list. UNVERIFIED against retail for every phase.
const HIDDEN: Record<number, Record<string, string[]>> = {
  1238: {
    // Futures Rewritten: the P2 snowflake floor, P3/P6 stage pieces and the scattered A8 field.
    P4: ['a8_plt', 'gimmick', 'p2-3', 'p2_1', 'p3-1', 'p3-2', 'p6-7'],
  },
};

export function hiddenLayers(territory: number, phase: string | undefined): string[] {
  return HIDDEN[territory]?.[phase ?? ''] ?? HIDDEN[territory]?.['*'] ?? [];
}
