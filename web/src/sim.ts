import { PacketClient } from './client';
import { omenPath } from './effects';
import { relayImports } from './relay';
import type { CatalogEntry, Snapshot } from './types';

// The sheets DataminingGameData reads; tools/Extract writes them from the game install.
const SHEETS = [
  'Action', 'BNpcBase', 'BNpcName', 'CharaMakeCustomize', 'CharaMakeType', 'ClassJob', 'ClassJobCategory',
  'ContentFinderCondition', 'Knockback', 'ModelChara', 'ModelSkeleton', 'Omen', 'Status', 'TerritoryType',
  'Transformation', 'Weather',
];

// The longest step the sim takes.
const REHEARSAL_STEP = 0.1;

interface HostExports {
  AddSheet(name: string, csv: string): void;
  Boot(): void;
  Catalog(): string;
  Start(id: string, strat: number, seed: number, role: number, botControlsPlayer: boolean): string;
  Stop(): void;
  SetPaused(paused: boolean): void;
  SetBotControl(enabled: boolean): void;
  UseAction(kind: string): string;
  Frame(dt: number, moveX: number, moveZ: number, facing: number): string;
  MpHost(relayUrl: string, name: string): string;
  MpJoin(relayUrl: string, code: string, name: string): string;
  MpLeave(): void;
  MpClaim(role: number): void;
  MpState(): string;
  SetVerbose(verbose: boolean): void;
}

export interface MpMember { name: string; host: boolean; me: boolean; role?: string }
export interface MpState {
  inSession: boolean; isHost: boolean; connected: boolean; reconnecting: boolean; code: string | null;
  error: string | null; waitingOn: string | null; waitingForHost: boolean; myRole?: string; members: MpMember[];
}

export class Sim {
  private constructor(private readonly host: HostExports) {}

  static async load(progress: (text: string) => void): Promise<Sim> {
    progress('Loading .NET runtime…');
    const frameworkUrl = `${import.meta.env.BASE_URL}_framework/dotnet.js`;
    // Imported outside Vite's module graph: _framework is a static public folder, and Vite's dev
    // server refuses to transform public files that are imported as modules.
    const importStatic = new Function('url', 'return import(url)') as (url: string) => Promise<{ dotnet: any }>;
    const { dotnet } = await importStatic(new URL(frameworkUrl, location.href).href);
    const runtime = await dotnet.withApplicationArguments().create();
    let exports: any;
    runtime.setModuleImports('relay', relayImports(() => exports.FluffySim.Web.Host.WebRelay));
    exports = await runtime.getAssemblyExports('FluffySim.Web.Sim');
    const host = exports.FluffySim.Web.Host.SimHost as HostExports;
    let done = 0;
    await Promise.all(SHEETS.map(async (name) => {
      const response = await fetch(`${import.meta.env.BASE_URL}assets/sheets/${name}.csv`);
      if (!response.ok) throw new Error(`Sheet ${name}.csv missing (${response.status}); run tools/extract.sh`);
      host.AddSheet(name, await response.text());
      progress(`Loading game data… ${++done}/${SHEETS.length}`);
    }));
    progress('Booting simulator…');
    host.Boot();
    host.SetVerbose(new URLSearchParams(location.search).has('verbose'));
    return new Sim(host);
  }

  catalog(): CatalogEntry[] { return JSON.parse(this.host.Catalog()); }

  start(id: string, strat: number, seed: number, role: number, bot: boolean): string {
    return this.host.Start(id, strat, seed, role, bot);
  }

  stop(): void { this.host.Stop(); }
  setPaused(paused: boolean): void { this.host.SetPaused(paused); }
  setBotControl(enabled: boolean): void { this.host.SetBotControl(enabled); }
  useAction(kind: string): string { return this.host.UseAction(kind); }
  mpHost(relayUrl: string, name: string): string { return this.host.MpHost(relayUrl, name); }
  mpJoin(relayUrl: string, code: string, name: string): string { return this.host.MpJoin(relayUrl, code, name); }
  mpLeave(): void { this.host.MpLeave(); }
  mpClaim(role: number): void { this.host.MpClaim(role); }
  mpState(): MpState { return JSON.parse(this.host.MpState()); }

  // Plays a scenario unseen from start to end. The runtime prepares each piece of code the first time
  // it runs, which in the middle of a fight held frames up by as much as 0.2 s. Returns the effects and
  // omens the run showed; `arena` hears of every state the arena takes; `progress` ends it early by
  // returning false. Only before the page's own frames begin: there is one sim.
  async rehearse(id: string, strat: number, role: number, began: (snapshot: Snapshot) => void,
    arena: (phase: string | undefined, layers: [number, boolean][], mapEffects: Map<number, number>, plays: PacketClient['mapPlays']) => void, progress: (seconds: number) => boolean): Promise<Set<string>> {
    const effects = new Set<string>(), client = new PacketClient();
    let layout = '';
    try {
      if (this.host.Start(id, strat, 1, role, true)) return effects;
      for (let n = 0; n < 6000; n++) {
        const json = this.host.Frame(REHEARSAL_STEP, 0, 0, NaN);
        for (const [path] of json.matchAll(/\w[\w/]*\.avfx/g)) effects.add(path);
        for (const [, omen] of json.matchAll(/"omen":"([^"]+)"/g)) effects.add(omenPath(omen));
        const now = /"phase":"[^"]*"/.exec(json)?.[0] + ' ' + /"layers":\[(?:\[[^\]]*\],?)*\]/.exec(json)?.[0];
        if (n === 0 || now !== layout || /"k":"map(?:Effect|Snapshot)"/.test(json)) {
          const snapshot = JSON.parse(json) as Snapshot;
          layout = now;
          client.apply(snapshot.packets ?? [], snapshot.clock);
          if (n === 0) began(snapshot);
          if (snapshot.territory) arena(snapshot.phase, snapshot.layers ?? [], client.mapEffects, client.mapPlays.splice(0));
        }
        if (n > 10 && !json.includes('"status":"Running"')) break;
        if (n % 4 === 3) { if (!progress(n * REHEARSAL_STEP)) break; await new Promise((r) => { setTimeout(r); }); }
      }
    } finally {
      this.host.Stop();
      // What the run still had to say goes unheard.
      this.host.Frame(0, 0, 0, NaN);
    }
    return effects;
  }

  // Milliseconds the last frame spent inside the .NET sim and parsing its snapshot.
  readonly cost = { step: 0, parse: 0, bytes: 0 };

  frame(dt: number, moveX: number, moveZ: number, facing: number): Snapshot {
    const t0 = performance.now();
    const json = this.host.Frame(dt, moveX, moveZ, facing);
    const t1 = performance.now();
    const snapshot = JSON.parse(json) as Snapshot;
    this.cost.step = t1 - t0;
    this.cost.parse = performance.now() - t1;
    this.cost.bytes = json.length;
    return snapshot;
  }
}
