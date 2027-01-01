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
  '968 3': [0.64, 0.71, 0.61], '968 2': [2.56, 1.87, 1.93], '968 46': [0.58, 0.88, 0.95], '968 47': [0.37, 0.47, 0.43], '968 66': [0.95, 0.78, 0.73],
  '1122 77': [0.66, 0.93, 0.98], '1122 78': [0.74, 0.54, 0.3], '1122 79': [0.87, 0.83, 0.78], '1122 89': [2.35, 1.25, 0.94], '1122 174': [1.18, 0.73, 0.45], '1122 176': [1.46, 1.37, 1.44],
};
// UNVERIFIED, measured on the bosses of recordings: how much of each colour of their light reaches the characters.
export const FIGURES: Record<string, number[]> = {
  '968 2': [0.35, 0.22, 0.2], '968 3': [0.28, 0.38, 0.56], '968 45': [0.4, 0.55, 0.8], '968 46': [0.3, 0.35, 0.8], '968 47': [1, 1.4, 2], '968 66': [0.6, 0.4, 0.8],
  '1122 77': [0.22, 0.36, 0.51], '1122 78': [0.85, 0.87, 1.11], '1122 79': [0.95, 1.4, 1.7], '1122 89': [0.94, 0.7, 0.99], '1122 174': [0.9, 0.9, 0.84], '1122 175': [0.85, 0.87, 1.11], '1122 176': [1.69, 1.49, 1.68],
};
// UNVERIFIED, measured on both dragons of Dragonsong's P6: how much more light the characters get from below than elsewhere.
export const SHADES: Record<string, number[]> = { '968 3': [16, 11, 5] };
// UNVERIFIED, measured in the same recordings: how much brighter the fog and the sky under the horizon show than in the weather.
export const VOIDS: Record<string, number[]> = { '968 3': [1.8, 1.55, 1.5], '968 47': [5.9, 1.3, 1.1], '968 66': [2.28, 2.72, 2.57], '1122 79': [1.11, 1.4, 1.35], '1122 176': [1.27, 0.51, 1.37] };
// UNVERIFIED: what everything far away fades into where a recording shows another colour than the weather's fog, sky included.
export const FAR_HAZE: Record<string, number> = { '968 2': 0x8f6838 };
// UNVERIFIED, as above: how far away that colour is all there is, in metres.
export const FAR_REACH: Record<string, number> = { '968 2': 600 };
// UNVERIFIED, measured in recordings: the colour over the horizon where the game's clouds hide the weather's sky.
export const SKIES: Record<string, number> = {};
// UNVERIFIED, measured in the same recordings: a carpet and polished metal give back less of the light from all around
// than the rest of their floor, and the metal's own glow is paler than its picture. By material: how much of its picture's colour and of its glow shows.
export const METALS: { name: RegExp; lit: number[]; glow: number[] }[] = [{ name: /r1fz_a3_g0005a/, lit: [0.26, 0.38, 0.43], glow: [1, 1, 1] }, { name: /z3oz_(a1_clo04|p5_clo03)z/, lit: [0.5, 0.55, 0.9], glow: [0.6, 0.75, 12] }];
// The duties whose recordings went through the colour preset in screenfx.ts.
export const PRESET = new Set(['968', '1122']);
