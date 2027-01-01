// The snapshot SimHost.Frame returns, in world coordinates (+X east, +Z south, rotation 0 = +Z).
export interface Cast {
  action: number;
  name: string;
  current: number;
  total: number;
  full?: boolean; // Its bar is full and its action still to come: the actor keeps its pose.
  bar?: number; // How long its bar runs, where that is longer than the cast.
  omenDelay?: number; // Seconds into the cast before its telegraph shows.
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
  loop?: number; // The StatusLoopVFX row its parameter picks.
}

export interface Actor {
  id: number;
  name: string;
  player: boolean;
  role?: string;
  job: number;
  pace?: number; // Another player's speed as they report it; the figure here only follows their poses.
  x: number; y: number; z: number;
  rot: number;
  hidden: boolean;
  hp: number;
  maxHp: number;
  radius: number;
  scale?: number; // the size a fight gave its model, in place of the model's own
  targetable: boolean;
  bnpcBase?: number;
  modelChara?: number;
  form?: number; // the Transformation row a status turned it into
  displayName?: string;
  hostile?: boolean;
  cast?: Cast;
  statuses: Status[];
}

// What the player used: at whom, where on the ground, and who shows it landing on them.
export interface Acted { actor: number; action: number; target?: number; at?: [number, number, number]; targets: number[]; }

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

// Learn Mode (SimHost.Learn.cs): positions are the world's, times the run's clock.
export interface LearnStep {
  label: string; text: string; kind: string; issued: number; deadline?: number; reached: boolean;
  x?: number; z?: number; reach?: number; sprint?: boolean; turn?: boolean; route?: [number, number][];
  action?: number; press?: number; name?: string;
}
export interface LearnNote { title: string; lines: string[] }
export interface LearnSheet { columns: string[]; icon: number; rows: { given: number; resolves: number; status: number; cells: string[] }[] }
export interface LearnState {
  started: number;
  timeline?: { time: number; name: string }[]; sheet?: LearnSheet | null; // only when they change
  current?: LearnStep; upcoming: LearnStep[]; actions: LearnStep[];
  cues: { kind: string; resolves: number; facing?: [number, number]; right: boolean }[];
  obstacles: [x: number, z: number, radius: number][];
  notes: LearnNote[];
  graded?: { title: string; grade: string; at: number; press: boolean };
  paused?: { rows: number[]; notes: LearnNote[] };
  report?: { cleared: boolean; down: boolean; steps: { deadline?: number; grade: string; text: string; press: boolean }[] };
}

export interface Snapshot {
  clock: number;
  tickMs?: number;
  snapshotMs?: number;
  t?: number;
  status?: string;
  paused?: boolean;
  // In a session: the host has started.
  together?: boolean;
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
  acted?: Acted[];
  packets?: Packet[];
  // How fast the sim's clock runs: below 1 in Learn Mode's slow motion, above in a fast-forward.
  speed?: number;
  learn?: LearnState;
  // The player's buttons: the party's limit break bars, cooldowns as [action, seconds left], and their own cast.
  limitBreak?: number;
  recasts?: [action: number, left: number][];
  casting?: { name: string; current: number; total: number };
}

// FluffySim's multiplayer GamePacket, discriminated by k (see AnoMech.Multiplayer.GamePackets).
export interface Packet { k: string; [field: string]: unknown; }

export interface CatalogEntry {
  id: string;
  native: boolean; learn: boolean;
  // Only for a duty of fewer than eight: its seats' names, null for those it doesn't have.
  seats?: (string | null)[];
  name: string;
  duty: string;
  phase: string;
  zone: string;
  type: string;
  strats: string[];
  // The duty's waymark layouts, which of them each strat plays with (-1: any), and whether the fight can be played without a party.
  waymarks: string[]; marks: number[]; alone: boolean;
}

export interface Waymark { slot: string; x: number; y: number; z: number; }

export interface ZoneInfo { territory: number; origin: [number, number, number]; waymarks: Waymark[]; }
