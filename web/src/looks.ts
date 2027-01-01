// How single arenas are lit, by territory and weather, where a weather's own values don't give what recordings show.

// Arenas under a roof, by territory and weather: Futures Rewritten's P1 and Dragonsong's P2. UNVERIFIED, by eye against
// recordings: that no sun gets in, how much brighter the lamps over the floor are than their strength over the square of
// their distance, and how the light from all around differs from the arena's own.
export const INDOORS: Record<string, { lamps: number; around: number[] }> = {
  '1238 2': { lamps: 30, around: [1.2, 1.8, 3.6] },
  '968 45': { lamps: 26, around: [1, 0.42, 0.27] },
};
// UNVERIFIED, measured on the floors of a recording: how much of each colour of a weather's light shows.
export const DIMMED: Record<string, number[]> = { '968 3': [0.45, 0.72, 0.98], '968 46': [0.68, 0.87, 1.65], '968 47': [1.22, 1.22, 1.65], '968 66': [0.87, 0.6, 0.73] };
// UNVERIFIED, measured on the bosses of recordings: how much of each colour of their light reaches the characters.
export const FIGURES: Record<string, number[]> = {
  '968 2': [1, 1, 1], '968 3': [0.4, 0.55, 1], '968 45': [0.4, 0.55, 0.8], '968 46': [0.3, 0.35, 0.8], '968 47': [1, 1.4, 2], '968 66': [0.6, 0.4, 0.8],
};
// UNVERIFIED, measured in the same recordings: how much brighter the fog and the sky under the horizon show than in the weather.
export const VOIDS: Record<string, number[]> = { '968 2': [5, 2.6, 6], '968 3': [1.1, 1.2, 1.7], '968 47': [1.5, 1.22, 1.29], '968 66': [2, 1.7, 2.4] };
// UNVERIFIED: what everything far away fades into where a recording shows another colour than the weather's fog, sky included.
export const FAR_HAZE: Record<string, number> = { '968 2': 0xa5582c };
