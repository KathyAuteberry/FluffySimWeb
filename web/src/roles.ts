// AnoMech.Core.Game.Party.PartyRole, in enum order; labels as FluffySim's PartyLayout.Full (JP).
export const ROLES = ['MainTank', 'OffTank', 'RegenHealer', 'ShieldHealer', 'MeleeDpsA', 'MeleeDpsB', 'PhysRangedDps', 'CasterDps'] as const;
export const ROLE_SHORT: Record<string, string> = {
  MainTank: 'MT', OffTank: 'ST', RegenHealer: 'H1', ShieldHealer: 'H2', MeleeDpsA: 'D1', MeleeDpsB: 'D2', PhysRangedDps: 'D3', CasterDps: 'D4',
};

export function roleColor(role: string): number {
  if (role.endsWith('Tank')) return 0x3f6fd8;
  if (role.endsWith('Healer')) return 0x3fae5a;
  return 0xc8423e;
}

// The combat jobs by ClassJob row, and which each seat may bring, its usual one first (sim HotbarActions.JobsOfSeat).
export const JOBS: Record<number, string> = {
  19: 'Paladin', 21: 'Warrior', 32: 'Dark Knight', 37: 'Gunbreaker', 24: 'White Mage', 28: 'Scholar', 33: 'Astrologian', 40: 'Sage',
  20: 'Monk', 22: 'Dragoon', 30: 'Ninja', 34: 'Samurai', 39: 'Reaper', 41: 'Viper', 23: 'Bard', 31: 'Machinist', 38: 'Dancer',
  25: 'Black Mage', 27: 'Summoner', 35: 'Red Mage', 42: 'Pictomancer',
};
export const JOBS_OF_ROLE: number[][] = [
  [21, 19, 32, 37], [19, 21, 32, 37], [24, 33], [28, 40],
  [22, 20, 30, 34, 39, 41], [20, 22, 30, 34, 39, 41], [23, 31, 38], [25, 27, 35, 42],
];
