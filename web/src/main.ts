import * as THREE from 'three';
import { Sim } from './sim';
import { SceneView } from './scene';
import { Controls } from './input';
import { Hud } from './hud';
import { loadGameData } from './gamedata';
import { ROLES, ROLE_SHORT } from './roles';
import { hiddenLayers } from './arenas';
import type { CatalogEntry, Packet, Snapshot } from './types';
import { PacketClient } from './client';
import { ModelLibrary } from './models';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $('load-status');
const scenarioSelect = $<HTMLSelectElement>('scenario');
const stratSelect = $<HTMLSelectElement>('strat');
const roleSelect = $<HTMLSelectElement>('role');
const seedInput = $<HTMLInputElement>('seed');
const autopilot = $<HTMLInputElement>('autopilot');
const menu = $('menu');

const models = new ModelLibrary();
const view = new SceneView($<HTMLCanvasElement>('view'), $('overlay'), models);
const controls = new Controls($('view'));
const hud = new Hud();
const DEFAULT_SCENARIO = 'Crystallize Time';

let sim: Sim | null = null;
let catalog: CatalogEntry[] = [];
let last: Snapshot | null = null;
let paused = false;
const focus = new THREE.Vector3(100, 0, 100);

async function boot(): Promise<void> {
  try {
    const [loaded] = await Promise.all([Sim.load((t) => (status.textContent = t)), loadGameData(), models.load()]);
    sim = loaded;
    catalog = sim.catalog();
    fillMenus();
    status.textContent = 'Ready.';
    // ?autostart lets the page start straight into a run, for automated checks and bookmarks.
    if (new URLSearchParams(location.search).has('autostart')) start();
  } catch (e) {
    console.error(e);
    status.textContent = `Failed to load: ${(e as Error).message}`;
  }
}

function fillMenus(): void {
  const params = new URLSearchParams(location.search);
  scenarioSelect.innerHTML = '';
  for (const entry of catalog) {
    const opt = document.createElement('option');
    opt.value = entry.id;
    opt.textContent = `${entry.zone} › ${entry.phase} › ${entry.name}`;
    scenarioSelect.appendChild(opt);
  }
  const preferred = params.get('scenario')
    ?? catalog.find((c) => c.type.includes('FruNative.CrystallizeTime'))?.id
    ?? catalog.find((c) => c.name.includes(DEFAULT_SCENARIO))?.id;
  if (preferred) scenarioSelect.value = preferred;
  roleSelect.innerHTML = ROLES.map((r, i) => `<option value="${i}">${ROLE_SHORT[r]} (${r})</option>`).join('');
  roleSelect.value = params.get('role') ?? '4';
  if (params.get('seed')) seedInput.value = params.get('seed')!;
  autopilot.checked = params.has('autopilot');
  fillStrats();
  if (params.get('strat')) stratSelect.value = params.get('strat')!;
}

function fillStrats(): void {
  const entry = catalog.find((c) => c.id === scenarioSelect.value);
  stratSelect.innerHTML = (entry?.strats ?? []).map((s, i) => `<option value="${i}">${s}</option>`).join('');
}

function start(): void {
  if (!sim) return;
  hud.clearLog();
  client.reset();
  const error = sim.start(scenarioSelect.value, Number(stratSelect.value || 0), Number(seedInput.value) | 0, Number(roleSelect.value), autopilot.checked);
  if (error) { hud.addLog(`Start failed: ${error}`); return; }
  paused = false;
  menu.classList.add('hidden');
}

scenarioSelect.addEventListener('change', fillStrats);
autopilot.addEventListener('change', () => sim?.setBotControl(autopilot.checked));
$('start').addEventListener('click', start);
$('stop').addEventListener('click', () => sim?.stop());
$('pause').addEventListener('click', () => togglePause());
$('reroll').addEventListener('click', () => { seedInput.value = String((Math.random() * 1e6) | 0); });
window.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'SELECT') return;
  if (e.code === 'Escape') menu.classList.toggle('hidden');
  if (e.code === 'Space') { togglePause(); e.preventDefault(); }
  if (e.code === 'Enter') start();
});

function togglePause(): void {
  paused = !paused;
  sim?.setPaused(paused);
}

// Per-frame costs in ms, readable from the console as __fsw.timing.
const timing = { sim: 0, render: 0, total: 0 };
const client = new PacketClient();
const packetLog: Packet[] = [];
(window as unknown as { __fsw: unknown }).__fsw = { timing, client, packetLog, view, controls, focus, get sim() { return sim; }, get last() { return last; } };

let previous = performance.now();
function loop(now: number): void {
  const dt = Math.min(0.1, (now - previous) / 1000);
  previous = now;
  controls.tick(dt);
  if (sim) {
    const move = controls.movement();
    const t0 = performance.now();
    last = sim.frame(dt, move.x, move.y, NaN);
    timing.sim = performance.now() - t0;
    if (last.packets) { client.apply(last.packets, last.clock); packetLog.push(...last.packets); if (packetLog.length > 2000) packetLog.splice(0, packetLog.length - 2000); }
    if (last.territory && last.origin) {
      void view.setArena(last.territory, new THREE.Vector3(...last.origin), 20);
      view.setHiddenLayers(hiddenLayers(last.territory, last.phase));
    }
    view.setWaymarks(last.waymarks ?? []);
    const me = last.actors?.find((a) => a.player);
    if (me) focus.lerp(new THREE.Vector3(me.x, me.y, me.z), Math.min(1, dt * 20));
    view.update(last, me?.id ?? null, client);
    hud.update(last, client);
  }
  controls.apply(view.camera, focus);
  const t1 = performance.now();
  view.render();
  timing.render = performance.now() - t1;
  timing.total = performance.now() - now;
  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
void boot();
