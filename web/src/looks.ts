// How single arenas are lit, by territory and weather, where a weather's own values don't give what recordings show.

// Arenas under a roof, by territory and weather: Futures Rewritten's P1 and Dragonsong's P2. UNVERIFIED, by eye against
// recordings: that no sun gets in, how much brighter the lamps over the floor are than their strength over the square of
// their distance, and how the light from all around differs from the arena's own.
export const INDOORS: Record<string, { lamps: number; around: number[] }> = {
  '1238 2': { lamps: 30, around: [1.2, 1.8, 3.6] },
  '968 45': { lamps: 26, around: [1, 0.42, 0.27] },
};
// UNVERIFIED, as above: how much brighter each colour of the lamps over open floors is.
export const LAMPS: Record<string, number[]> = { '968 46': [17, 6, 13], '968 47': [125, 55, 25] };
// UNVERIFIED, measured on the floors of a recording: how much of each colour of a weather's light shows.
export const DIMMED: Record<string, number[]> = {
  '968 3': [0.45, 0.72, 0.98], '968 2': [1.6, 1.35, 1.5], '968 46': [0.27, 0.8, 1.38], '968 47': [0.25, 0.5, 0.9], '968 66': [1, 0.71, 0.92],
  '1122 77': [0.52, 0.88, 1.4], '1122 78': [0.44, 0.43, 0.48], '1122 79': [0.89, 0.81, 0.91], '1122 89': [2.02, 1.03, 1.44], '1122 174': [1.03, 0.71, 0.66], '1122 176': [1.33, 1.16, 1.91],
};
// UNVERIFIED, measured on the bosses of recordings: how much of each colour of their light reaches the characters.
export const FIGURES: Record<string, number[]> = {
  '968 2': [1, 1, 1], '968 3': [0.4, 0.55, 1], '968 45': [0.4, 0.55, 0.8], '968 46': [0.3, 0.35, 0.8], '968 47': [1, 1.4, 2], '968 66': [0.6, 0.4, 0.8],
  '1122 77': [0.19, 0.37, 0.62], '1122 78': [0.85, 0.87, 1.11], '1122 79': [0.39, 0.56, 0.74], '1122 89': [0.88, 0.62, 1.34], '1122 174': [0.85, 0.87, 1.11], '1122 175': [0.85, 0.87, 1.11], '1122 176': [0.99, 0.85, 1.24],
};
// UNVERIFIED, measured in the same recordings: how much brighter the fog and the sky under the horizon show than in the weather.
export const VOIDS: Record<string, number[]> = { '968 2': [11.3, 11.4, 16], '968 3': [1.1, 1.2, 1.7], '968 47': [1.5, 1.22, 1.29], '968 66': [2.35, 2.35, 3.28], '1122 79': [0.77, 1.5, 1.8], '1122 176': [1.25, 0.08, 1.61] };
// UNVERIFIED: what everything far away fades into where a recording shows another colour than the weather's fog, sky included.
export const FAR_HAZE: Record<string, number> = { '968 2': 0xa5582c };
// UNVERIFIED, as above: how far away that colour is all there is, in metres.
export const FAR_REACH: Record<string, number> = { '968 2': 600 };
// UNVERIFIED, measured in recordings: the colour over the horizon where the game's clouds hide the weather's sky.
export const SKIES: Record<string, number> = { '968 3': 0x184a84, '968 47': 0x053273, '968 66': 0x5c0f4a };
