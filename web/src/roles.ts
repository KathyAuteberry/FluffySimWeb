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
