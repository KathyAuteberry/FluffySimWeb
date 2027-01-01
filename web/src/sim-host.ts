import { relayImports } from './relay';

// The .NET sim's own entry points (sim Host/SimHost*.cs).
export interface HostExports {
  AddSheet(name: string, csv: string): void;
  Boot(): void;
  Catalog(): string;
  Start(id: string, strat: number, seed: number, role: number, job: number, botControlsPlayer: boolean): string;
  Stop(): void;
  SetPaused(paused: boolean): void;
  SetBotControl(enabled: boolean): void;
  Ground(action: number): string;
  UseAction(action: number, target: number, x: number, z: number): string;
  Hotbar(scenarioId: string, job: number): string;
  SetLearn(learn: boolean, pauseOnNewDebuffs: boolean, slowMotion: boolean): void;
  SetTankMitigation(required: boolean): void;
  SetOptions(hardBots: boolean, showParty: boolean, godMode: boolean, alone: boolean, waymarks: number): void;
  Settings(scenarioId: string, role: number): string;
  SettingsChange(scenarioId: string, role: number, key: string, value: string): string;
  SettingsApply(scenarioId: string, role: number, values: string): string;
  SettingsOwn(scenarioId: string, role: number, word: string): string;
  Frame(dt: number, moveX: number, moveZ: number, facing: number): string;
  MpPlayable(ids: string[] | null): void;
  MpHost(relayUrl: string, name: string): string;
  MpChoose(scenarioId: string): void;
  MpRelease(): void;
  MpJoin(relayUrl: string, code: string, name: string): string;
  MpLeave(): void;
  MpClaim(role: number, job: number): void;
  MpState(): string;
  ChatNews(stamp: number, after: number, shown: boolean): string;
  ChatSend(text: string): string;
  ChatMute(member: string, muted: boolean): void;
  SetVerbose(verbose: boolean): void;
}

// Starts the runtime where it is called: the page or sim-worker.ts.
export async function startRuntime(): Promise<HostExports> {
  // Imported outside Vite's module graph: _framework is a static public folder, and Vite's dev
  // server refuses to transform public files that are imported as modules.
  const importStatic = new Function('url', 'return import(url)') as (url: string) => Promise<{ dotnet: any }>;
  const { dotnet } = await importStatic(new URL(`${import.meta.env.BASE_URL}_framework/dotnet.js`, self.location.origin).href);
  const runtime = await dotnet.withApplicationArguments().create();
  let exports: any;
  runtime.setModuleImports('relay', relayImports(() => exports.FluffySim.Web.Host.WebRelay));
  exports = await runtime.getAssemblyExports('FluffySim.Web.Sim');
  return exports.FluffySim.Web.Host.SimHost as HostExports;
}

// What the page asks of a sim in a worker, and what it hears back.
export type SimRequest = { id: number; name: keyof HostExports; args: unknown[] } | { id: number; frame: { dt: number; moveX: number; moveZ: number; facing: number } };
export interface SimReply { id: number; result?: unknown; frames?: string[]; step?: number; error?: string }
