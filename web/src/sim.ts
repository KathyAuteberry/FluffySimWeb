import { t } from './i18n';
import type { ChatNews, SendResult } from './chat';
import { PacketClient } from './client';
import { omenPath } from './effects';
import { startRuntime, type HostExports, type SimReply, type SimRequest } from './sim-host';
import type { Button } from './hotbar';
import type { Form } from './settings';
import type { CatalogEntry, Snapshot } from './types';
import { Steps, type Sent } from './walk';

// The sheets DataminingGameData reads; tools/Extract writes them from the game install.
const SHEETS = [
  'Action', 'BNpcBase', 'BNpcName', 'CharaMakeCustomize', 'CharaMakeType', 'ClassJob', 'ClassJobCategory',
  'ContentFinderCondition', 'Knockback', 'ModelChara', 'ModelSkeleton', 'Omen', 'Status', 'TerritoryType',
  'Transformation', 'Weather',
];

// The longest step the sim takes.
const REHEARSAL_STEP = 0.1;

export interface MpMember { name: string; host: boolean; me: boolean; versionProblem: string | null; role?: string; job?: number }
export interface MpState {
  inSession: boolean; isHost: boolean; connected: boolean; reconnecting: boolean; code: string | null;
  error: string | null; waitingOn: string | null; checking: boolean; started: boolean; scenario: string | null; waitingForHost: boolean;
  // The host picked a fight this FluffySim doesn't have; and, for the host, why the room can't play a fight, by its id.
  missing: string | null; unplayable?: Record<string, string>;
  myRole?: string; members: MpMember[];
}

// In the page a call answers at once, from a worker later.
type Soon<T> = T | Promise<T>;

export abstract class Sim {
  protected abstract call(name: keyof HostExports, ...args: unknown[]): Soon<any>;

  // Takes the sim `dt` seconds on. From a worker the answer comes a frame later: this returns the
  // newest state there is, and never the same packets twice.
  abstract frame(dt: number, moveX: number, moveZ: number, facing: number): Snapshot | null;
  // Of the player's walking, what the last frame()'s snapshot was the first to take in, and what it hasn't yet:
  // last comes what the player does right now, which takes no time of its own.
  answered: Sent | null = null;
  underway: Sent[] = [];

  abstract mpState(): MpState;

  // The sim runs in a worker, off the drawing thread. ?simpage runs it in the page, where a call
  // answers at once: for tools that step a clock of their own, and for browsers whose worker fails.
  static async load(progress: (text: string) => void): Promise<Sim> {
    progress(t('Loading .NET runtime…'));
    if (!new URLSearchParams(location.search).has('simpage')) {
      let worker: WorkerSim | undefined;
      try { return await Sim.boot(worker = new WorkerSim(), progress); } catch (err) {
        console.warn('the sim did not start in a worker; running it in the page', err);
        worker?.end();
      }
    }
    return Sim.boot(new PageSim(await startRuntime()), progress);
  }

  private static async boot(sim: Sim, progress: (text: string) => void): Promise<Sim> {
    let done = 0;
    await Promise.all(SHEETS.map(async (name) => {
      const response = await fetch(`${import.meta.env.BASE_URL}assets/sheets/${name}.csv`);
      if (!response.ok) throw new Error(`Sheet ${name}.csv missing (${response.status}); run tools/extract.sh`);
      await sim.call('AddSheet', name, await response.text());
      progress(t('Loading game data… {n}/{all}', { n: ++done, all: SHEETS.length }));
    }));
    progress(t('Booting simulator…'));
    await sim.call('Boot');
    await sim.call('SetVerbose', new URLSearchParams(location.search).has('verbose'));
    return sim;
  }

  async catalog(): Promise<CatalogEntry[]> { return JSON.parse(await this.call('Catalog')); }

  start(id: string, strat: number, seed: number, role: number, job: number, bot: boolean): Soon<string> {
    return this.call('Start', id, strat, seed, role, job, bot);
  }

  stop(): void { void this.call('Stop'); }
  setPaused(paused: boolean): void { void this.call('SetPaused', paused); }
  setBotControl(enabled: boolean): void { void this.call('SetBotControl', enabled); }
  // Range and radius of a button's action when it is placed on the ground.
  async ground(action: number): Promise<{ range: number; radius: number } | null> {
    const [range, radius] = (await this.call('Ground', action)).split(',').map(Number);
    return radius ? { range, radius } : null;
  }
  // What happened, or '' when the sim took no notice.
  useAction(action: number, target: number, spot: { x: number; z: number } | null): Soon<string> { return this.call('UseAction', action, target, spot?.x ?? NaN, spot?.z ?? NaN); }
  async hotbar(scenario: string, job: number): Promise<Button[]> { return JSON.parse(await this.call('Hotbar', scenario, job)); }
  // For the runs started from now on.
  setLearn(learn: boolean, pause: boolean, slow: boolean): void { void this.call('SetLearn', learn, pause, slow); }
  setTankMitigation(required: boolean): void { void this.call('SetTankMitigation', required); }
  async settings(id: string, role: number): Promise<Form> { return JSON.parse(await this.call('Settings', id, role)); }
  async changeSetting(id: string, role: number, key: string, value: string): Promise<Form> { return JSON.parse(await this.call('SettingsChange', id, role, key, value)); }
  async ownSettings(id: string, role: number, word: string): Promise<Form> { return JSON.parse(await this.call('SettingsOwn', id, role, word)); }
  async applySettings(id: string, role: number, set: Record<string, string>): Promise<Form> { return JSON.parse(await this.call('SettingsApply', id, role, JSON.stringify(set))); }
  setOptions(hardBots: boolean, showParty: boolean, godMode: boolean, alone: boolean, waymarks: number): void { void this.call('SetOptions', hardBots, showParty, godMode, alone, waymarks); }
  // The fights this page offers, null for all. Before hosting or joining.
  setPlayable(ids: string[] | null): Soon<void> { return this.call('MpPlayable', ids); }
  mpHost(relayUrl: string, name: string): Soon<string> { return this.call('MpHost', relayUrl, name); }
  mpJoin(relayUrl: string, code: string, name: string): Soon<string> { return this.call('MpJoin', relayUrl, code, name); }
  // The host's pick, for the guests to see.
  mpChoose(scenarioId: string): void { void this.call('MpChoose', scenarioId); }
  mpLeave(): void { void this.call('MpLeave'); }
  mpRelease(): void { void this.call('MpRelease'); }
  mpClaim(role: number, job: number): void { void this.call('MpClaim', role, job); }
  // Null when nothing has changed since `stamp`.
  async chatNews(stamp: number, after: number, shown: boolean): Promise<ChatNews | null> { const json: string = await this.call('ChatNews', stamp, after, shown); return json ? JSON.parse(json) : null; }
  chatSend(text: string): Soon<SendResult> { return this.call('ChatSend', text); }
  chatMute(member: string, muted: boolean): void { void this.call('ChatMute', member, muted); }

  // Plays a scenario unseen from start to end. The runtime prepares each piece of code the first time
  // it runs, which in the middle of a fight held frames up by as much as 0.2 s. Returns the effects and
  // omens the run showed; `arena` hears of every state the arena takes; `progress` ends it early by
  // returning false. Only before the page's own frames begin: there is one sim.
  async rehearse(id: string, strat: number, role: number, began: (snapshot: Snapshot) => void,
    arena: (phase: string | undefined, weather: number, layers: [number, boolean][], mapEffects: Map<number, number>, plays: PacketClient['mapPlays']) => void, progress: (seconds: number) => boolean): Promise<Set<string>> {
    const effects = new Set<string>(), client = new PacketClient();
    let layout = '';
    try {
      if (await this.call('Start', id, strat, 1, role, 0, true)) return effects;
      for (let n = 0; n < 6000; n++) {
        const json: string = await this.call('Frame', REHEARSAL_STEP, 0, 0, NaN);
        for (const [path] of json.matchAll(/\w[\w/]*\.avfx/g)) effects.add(path);
        for (const [, omen] of json.matchAll(/"omen":"([^"]+)"/g)) effects.add(omenPath(omen));
        // A head marker comes by its Lockon row; Vfx.load finds the file.
        for (const [, id] of json.matchAll(/"Category":34,"Args":\[(\d+)/g)) effects.add(`vfx/lockon/eff/${id}.avfx`);
        const now = /"phase":"[^"]*"/.exec(json)?.[0] + ' ' + /"layers":\[(?:\[[^\]]*\],?)*\]/.exec(json)?.[0];
        if (n === 0 || now !== layout || /"k":"(?:map(?:Effect|Snapshot)|weather)"/.test(json)) {
          const snapshot = JSON.parse(json) as Snapshot;
          layout = now;
          client.apply(snapshot.packets ?? [], snapshot.clock);
          if (n === 0) began(snapshot);
          if (snapshot.territory) arena(snapshot.phase, client.weather.id, snapshot.layers ?? [], client.mapEffects, client.mapPlays.splice(0));
        }
        if (n > 10 && !json.includes('"status":"Running"')) break;
        if (n % 4 === 3) { if (!progress(n * REHEARSAL_STEP)) break; await new Promise((r) => { setTimeout(r); }); }
      }
    } finally {
      await this.call('Stop');
      // What the run still had to say goes unheard.
      await this.call('Frame', 0, 0, 0, NaN);
    }
    return effects;
  }

  // Milliseconds the last frame spent inside the .NET sim and parsing its snapshot.
  readonly cost = { step: 0, parse: 0, bytes: 0 };
}

class PageSim extends Sim {
  constructor(private readonly host: HostExports) { super(); }

  protected call(name: keyof HostExports, ...args: unknown[]): any { return (this.host[name] as (...a: unknown[]) => unknown)(...args); }

  mpState(): MpState { return JSON.parse(this.host.MpState()); }

  frame(dt: number, moveX: number, moveZ: number, facing: number): Snapshot {
    const t0 = performance.now();
    const json = this.host.Frame(dt, moveX, moveZ, facing);
    const t1 = performance.now();
    const snapshot = JSON.parse(json) as Snapshot;
    this.cost.step = t1 - t0;
    this.cost.parse = performance.now() - t1;
    this.cost.bytes = json.length;
    this.answered = { dt, x: moveX, z: moveZ, facing };
    this.underway = [{ ...this.answered, dt: 0 }];
    return snapshot;
  }
}

const NO_SESSION: MpState = { inSession: false, isHost: false, connected: false, reconnecting: false, code: null, error: null, waitingOn: null, checking: false, started: false, scenario: null, waitingForHost: false, missing: null, members: [] };
// The longest pause the sim catches up on.
const CATCH_UP = 5;

class WorkerSim extends Sim {
  private readonly worker = new Worker(new URL('./sim-worker.ts', import.meta.url), { type: 'module' });
  private readonly waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private nextId = 1;
  // The frame asked for and not yet answered; time passing meanwhile goes with the next one.
  private asked = 0;
  private readonly owed = new Steps(CATCH_UP);
  private flight: Sent | null = null;
  private arrived: string[] = [];
  private latest: Snapshot | null = null;
  private session = NO_SESSION;
  private asking = false;

  constructor() {
    super();
    this.worker.onmessage = (e: MessageEvent<SimReply>) => this.hear(e.data);
    this.worker.onerror = (e) => { for (const w of this.waiting.values()) w.reject(new Error(e.message)); this.waiting.clear(); };
  }

  end(): void { this.worker.terminate(); }

  private hear(m: SimReply): void {
    if (m.id === this.asked) {
      this.asked = 0;
      if (m.error) console.error('sim worker:', m.error);
      this.arrived.push(...m.frames ?? []);
      this.cost.step = m.step ?? 0;
      return;
    }
    const w = this.waiting.get(m.id);
    this.waiting.delete(m.id);
    if (m.error) w?.reject(new Error(m.error)); else w?.resolve(m.result);
  }

  private send(m: SimRequest): void { this.worker.postMessage(m); }

  protected call(name: keyof HostExports, ...args: unknown[]): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => { this.waiting.set(id, { resolve, reject }); this.send({ id, name, args }); });
  }

  // What the run before still had to say must not reach the new one.
  async start(id: string, strat: number, seed: number, role: number, job: number, bot: boolean): Promise<string> {
    this.arrived = [];
    this.asked = 0;
    this.owed.take();
    this.flight = null;
    this.latest = null;
    const error = await super.start(id, strat, seed, role, job, bot);
    // Whether it went through is read from here; what was known before is out of date.
    this.session = JSON.parse(await this.call('MpState'));
    return error;
  }

  mpState(): MpState {
    if (!this.asking) {
      this.asking = true;
      void this.call('MpState').then((json: string) => { this.session = JSON.parse(json); }).catch(() => {}).finally(() => { this.asking = false; });
    }
    return this.session;
  }

  frame(dt: number, moveX: number, moveZ: number, facing: number): Snapshot | null {
    const now: Sent = { dt, x: moveX, z: moveZ, facing };
    this.owed.add(now);
    this.answered = this.asked ? null : this.flight;
    if (!this.asked) {
      this.asked = this.nextId++;
      this.flight = this.owed.take();
      this.send({ id: this.asked, frame: { dt: this.flight.dt, moveX: this.flight.x, moveZ: this.flight.z, facing: this.flight.facing } });
    }
    this.underway = [...(this.flight ? [this.flight] : []), this.owed.sum(), { ...now, dt: 0 }];
    const began = performance.now(), snapshots = this.arrived.map((json) => JSON.parse(json) as Snapshot);
    this.cost.bytes = this.arrived.reduce((n, json) => n + json.length, 0);
    this.arrived = [];
    const base = snapshots.pop() ?? this.latest;
    if (!base) return null;
    this.latest = { ...base, packets: undefined, events: [], acted: undefined };
    this.cost.parse = performance.now() - began;
    if (!snapshots.length) return base;
    // What is said only once must not go with a skipped snapshot.
    if (base.learn) for (const s of snapshots) { base.learn.timeline ??= s.learn?.timeline; if (base.learn.sheet === undefined) base.learn.sheet = s.learn?.sheet; }
    snapshots.push(base);
    return { ...base, packets: snapshots.flatMap((s) => s.packets ?? []), events: snapshots.flatMap((s) => s.events ?? []), acted: snapshots.flatMap((s) => s.acted ?? []) };
  }
}
