import { language, t } from './i18n.ts';
import { dutyName } from './simtext.ts';

// What a built copy offers. Development keeps every fight. ship.mjs reads this too.

// FluffySim Native scenarios of these duties; a later version adds names here.
export const PUBLIC_DUTIES: readonly string[] = ['Futures Rewritten', 'Dancing Mad', "Dragonsong's Reprise", 'The Omega Protocol'];

// A fight as the sim's catalogue and data/needs.json describe it.
export interface Offerable { id: string; duty: string; native: boolean }

export const inPublicVersion = (f: Offerable): boolean => f.native && PUBLIC_DUTIES.includes(f.duty);

// The fights of a menu. In development a link may also name a scenario FluffySim has since remade.
export const onMenu = (f: Offerable, built: boolean, named: string | null): boolean => (built ? inPublicVersion(f) : f.native || f.id === named);

// A fight the page's FluffySim doesn't have either.
export const hostPickMissing = (id: string): string => t('The host picked “{fight}”, which your version of FluffySim doesn’t have.', { fight: id });

const offered = (type: 'conjunction' | 'disjunction'): string => new Intl.ListFormat(language(), { type }).format(PUBLIC_DUTIES.map(dutyName));

export const namedNotOffered = (id: string): string => t('This version of the page doesn’t have “{fight}”. It has {duties}.', { fight: id, duties: offered('conjunction') });
export const hostPickNotOffered = (id: string, left: boolean): string => left
  ? t('You left the session: the host started “{fight}”, which this version of the page doesn’t have. Join again once they pick a {duties} mechanic.', { fight: id, duties: offered('disjunction') })
  : t('The host picked “{fight}”, which this version of the page doesn’t have. Ask them for a {duties} mechanic.', { fight: id, duties: offered('disjunction') });
