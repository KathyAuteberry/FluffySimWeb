// The snapshot SimHost.Frame returns, in world coordinates (+X east, +Z south, rotation 0 = +Z).
export interface Cast {
  action: number;
  name: string;
  current: number;
  total: number;
  rot: number;
  x: number; y: number; z: number;
  castType?: number;
  range?: number;
  width?: number;
  omen?: string;
  targetArea?: boolean;
  target?: number;
}

export interface Status {
  id: number;
  name: string;
  param: number;
  remaining: number;
  source: number;
}

export interface Actor {
  id: number;
  name: string;
  player: boolean;
  role?: string;
  job: number;
  x: number; y: number; z: number;
  rot: number;
  hidden: boolean;
  hp: number;
  maxHp: number;
  radius: number;
  targetable: boolean;
  bnpcBase?: number;
  modelChara?: number;
  form?: number; // the Transformation row a status turned it into
  displayName?: string;
  hostile?: boolean;
  cast?: Cast;
  statuses: Status[];
  avfx?: string[];
}

export interface EventObject {
  id: number; eobj: number;
  state: number; // The state it was spawned in; later ones come as beats.
  x: number; y: number; z: number; rot: number;
  hidden: boolean;
}

export interface Vfx {
  path: string;
  x: number; y: number; z: number; rot: number;
  sx: number; sy: number; sz: number;
  age: number;
}

export interface Tether { id: number; a: number; b: number; }

export interface Snapshot {
  clock: number;
  tickMs?: number;
  snapshotMs?: number;
  t?: number;
  status?: string;
  paused?: boolean;
  scenario?: string;
  origin?: [number, number, number];
  actors?: Actor[];
  eobjs?: EventObject[];
  vfx?: Vfx[];
  tethers?: Tether[];
  territory?: number;
  phase?: string;
  waymarks?: Waymark[];
  layers?: [number, boolean][];
  boundary?: { shape: 'circle' | 'square'; size: number };
  bgm?: { track: number; plays: number; offset: number };
  events: string[];
  acted?: [actor: number, action: number][];
  packets?: Packet[];
  // The player's buttons: the party's limit break bars, cooldowns as [action, seconds left], and their own cast.
  limitBreak?: number;
  recasts?: [action: number, left: number][];
  casting?: { name: string; current: number; total: number };
}

// FluffySim's multiplayer GamePacket, discriminated by k (see AnoMech.Multiplayer.GamePackets).
export interface Packet { k: string; [field: string]: unknown; }

export interface CatalogEntry {
  id: string;
  native: boolean;
  name: string;
  duty: string;
  phase: string;
  zone: string;
  type: string;
  strats: string[];
}

export interface Waymark { slot: string; x: number; y: number; z: number; }

export interface ZoneInfo { territory: number; origin: [number, number, number]; waymarks: Waymark[]; }
