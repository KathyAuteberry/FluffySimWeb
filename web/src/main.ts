import { initAssets, OWN_FILES_ONLY } from './assets';
import { registerAssetWorker } from './extract';
import { Library } from './library';
import { getFight, openLibrary } from './library-ui';
import { params, resumeWith } from './resume';
import { fightRunning } from './store';
import { Targeting } from './targeting';
import * as THREE from 'three';
import { Sim } from './sim';
import { SceneView } from './scene';
import { Controls, type MovementType } from './input';
import { esc } from './escape';
import { Hud } from './hud';
import { Hotbar, type Button } from './hotbar';
import { KeyBinder } from './keybind';
import { Keys } from './keys';
import { Learn } from './learn';
import { loadGameData } from './gamedata';
import { JOBS, JOBS_OF_ROLE, ROLES, ROLE_SHORT } from './roles';
import type { CatalogEntry, Packet, Snapshot } from './types';
import { PacketClient } from './client';
import { ModelLibrary } from './models';
import { PerfOverlay } from './perf';
import { Music } from './audio';
import { Sounds } from './sounds';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $('load-status');
const dutySelect = $<HTMLSelectElement>('duty');
const scenarioSelect = $<HTMLSelectElement>('scenario');
const stratSelect = $<HTMLSelectElement>('strat');
const roleSelect = $<HTMLSelectElement>('role');
const jobSelect = $<HTMLSelectElement>('job');
const mitigation = $<HTMLInputElement>('mitigation');
const seedInput = $<HTMLInputElement>('seed');
const autopilot = $<HTMLInputElement>('autopilot');
const movementSelect = $<HTMLSelectElement>('movement');
const menu = $('menu');

const models = new ModelLibrary();
const music = new Music();
const sounds = new Sounds();
const volumeInput = $<HTMLInputElement>('volume');
const view = new SceneView($<HTMLCanvasElement>('view'), $('overlay'), models);
view.heard = (path, from) => sounds.play(path, from.distanceTo(focus));
const keys = new Keys();
const controls = new Controls($('view'), keys);
if (controls.pinned) {
  // The game's default field of view, so a pinned recording lines up with one made in game.
  view.camera.fov = 44.7;
  view.camera.updateProjectionMatrix();
}
const hud = new Hud();
// What this browser has been given, in a built copy.
let library: Library | null = null;
const has = (id: string): boolean => !library || library.ready(id);

// Asks for a fight's files if some are missing. False when it can't start now.
let asking = false;
async function getFiles(id: string): Promise<boolean> {
  if (!library) return true;
  if (asking) return false;
  asking = true;
  const before = has(id), answer = await getFight(library, id);
  asking = false;
  if (answer === 'reload') resumeWith({ scenario: id, strat: stratSelect.value, seed: seedInput.value, role: roleSelect.value, job: jobSelect.value, autostart: '', ...(autopilot.checked ? { autopilot: '' } : {}) });
  if (answer !== 'ready') return false;
  if (!before) await filesCame();
  return true;
}

// The lists name the new files; nothing asked for them before.
async function filesCame(): Promise<void> {
  await Promise.all([models.load(), music.load(), sounds.load()]);
  const id = scenarioSelect.value;
  fillScenarios();
  scenarioSelect.value = id;
  chooseFight();
}
$('files').addEventListener('click', () => { if (library) void openLibrary(library).then((replaced) => (replaced ? location.reload() : filesCame())); });
const targeting = new Targeting($('view'), $('overlay'), view.camera, view.scene);
const DEFAULT_SCENARIO = 'Crystallize Time', DEFAULT_ID = 'Futures Rewritten (Ultimate) — P4 Crystallize Time';
const LOADING = 'Preparing the fight…', SKIP = ' Press Start again to skip.';

let sim: Sim | null = null;
let catalog: CatalogEntry[] = [];
let last: Snapshot | null = null;
let paused = false;
const focus = new THREE.Vector3(100, 0, 100);

async function boot(): Promise<void> {
  try {
    if (!OWN_FILES_ONLY) await initAssets(await registerAssetWorker());
    // On the development server every file is there: nothing is asked for.
    if (OWN_FILES_ONLY) { const lib = await Library.open(); if (typeof lib !== 'string') library = lib; }
    $('files').hidden = !library;
    const [loaded] = await Promise.all([Sim.load((t) => (status.textContent = t)), loadGameData(), models.load(), music.load(), sounds.load()]);
    // The older scenarios FluffySim remade stay out of the menu; a link can still name one.
    const wanted = params.get('scenario');
    catalog = (await loaded.catalog()).filter((c) => c.native || c.id === wanted);
    await rehearse(loaded);
    sim = loaded;
    sim.setTankMitigation(mitigation.checked);
    fillMenus();
    status.textContent = LOADING;
    void view.prepared().then(() => { if (status.textContent === LOADING) status.textContent = 'Ready.'; });
    // ?autostart lets the page start straight into a run, for automated checks and bookmarks.
    if (params.has('autostart') || early) void start();
  } catch (e) {
    console.error(e);
    status.textContent = `Failed to load: ${(e as Error).message}`;
  }
}

function preferredScenario(): CatalogEntry | undefined {
  return catalog.find((c) => c.id === params.get('scenario'))
    ?? (library && !library.ready(DEFAULT_ID) ? catalog.find((c) => library!.chosen.has(c.id) && library!.ready(c.id)) : undefined)
    ?? catalog.find((c) => c.type.includes('FruNative.CrystallizeTime'))
    ?? catalog.find((c) => c.name.includes(DEFAULT_SCENARIO));
}

function fillMenus(): void {
  const duties = [...new Set(catalog.map((c) => c.duty))];
  dutySelect.innerHTML = duties.map((d) => `<option>${esc(d)}</option>`).join('');
  const preferred = preferredScenario();
  if (preferred) dutySelect.value = preferred.duty;
  fillScenarios();
  if (preferred) scenarioSelect.value = preferred.id;
  roleSelect.innerHTML = ROLES.map((r, i) => `<option value="${i}">${ROLE_SHORT[r]}</option>`).join('');
  roleSelect.value = params.get('role') ?? '4';
  fillJobs(params.get('job'));
  if (params.get('seed')) seedInput.value = params.get('seed')!;
  autopilot.checked = params.has('autopilot');
  fillStrats();
  if (params.get('strat')) stratSelect.value = params.get('strat')!;
}

// The chosen instance's mechanics, grouped by phase.
function fillScenarios(): void {
  scenarioSelect.innerHTML = '';
  let group: HTMLOptGroupElement | null = null;
  for (const entry of catalog.filter((c) => c.duty === dutySelect.value)) {
    if (group?.label !== entry.phase) {
      group = document.createElement('optgroup');
      group.label = entry.phase;
      scenarioSelect.appendChild(group);
    }
    const opt = document.createElement('option');
    opt.value = entry.id;
    opt.textContent = `${entry.name}${entry.learn ? '  · Learn' : ''}${has(entry.id) ? '' : '  ⇣'}`;
    if (!has(entry.id)) opt.title = 'Its files are made from your game when you first start it';
    group.appendChild(opt);
  }
}

// The seat's jobs, the one played there last first picked.
const LAST_JOBS = 'fsw.jobs';
const lastJobs = JSON.parse(localStorage.getItem(LAST_JOBS) ?? '{}') as Record<string, string>;
function fillJobs(wanted?: string | null): void {
  const jobs = JOBS_OF_ROLE[Number(roleSelect.value)];
  jobSelect.innerHTML = jobs.map((j) => `<option value="${j}">${JOBS[j]}</option>`).join('');
  const pick = wanted ?? lastJobs[roleSelect.value];
  jobSelect.value = pick && jobs.includes(Number(pick)) ? pick : String(jobs[0]);
  void fillHotbar();
}

async function fillHotbar(): Promise<void> {
  const job = Number(jobSelect.value), asked = scenarioSelect.value;
  const buttons = await sim?.hotbar(asked, job);
  if (buttons && job === Number(jobSelect.value) && asked === scenarioSelect.value) hotbar.set(job, buttons);
}

// Learn Mode, where the fight has it, and the plugin's two settings for it.
const learnOn = $<HTMLInputElement>('learn-on'), playOn = $<HTMLInputElement>('learn-off');
const learnPause = $<HTMLInputElement>('learn-pause'), learnSlow = $<HTMLInputElement>('learn-slow');
{
  const saved = JSON.parse(localStorage.getItem('fsw.learn') ?? '{}') as { on?: boolean; pause?: boolean; slow?: boolean };
  (params.has('learn') || saved.on ? learnOn : playOn).checked = true;
  learnPause.checked = saved.pause ?? true;
  learnSlow.checked = saved.slow ?? false;
}
function setLearning(): void { sim?.setLearn(learnOn.checked && !learnOn.disabled, learnPause.checked, learnSlow.checked); }
function showLearning(): void {
  const there = !!catalog.find((c) => c.id === scenarioSelect.value)?.learn, alone = !sim?.mpState().inSession;
  learnOn.disabled = !there || !alone;
  $('learn-options').hidden = !learnOn.checked || learnOn.disabled;
  $('learn-hint').textContent = !there ? 'FluffySim has no Learn Mode for this mechanic yet.' : !alone ? 'Learn Mode is for playing alone.' : '';
}
for (const e of [learnOn, playOn, learnPause, learnSlow]) e.addEventListener('change', () => {
  localStorage.setItem('fsw.learn', JSON.stringify({ on: learnOn.checked, pause: learnPause.checked, slow: learnSlow.checked }));
  showLearning();
});

function fillStrats(): void {
  showLearning();
  void fillHotbar();
  const entry = catalog.find((c) => c.id === scenarioSelect.value);
  stratSelect.innerHTML = (entry?.strats ?? []).map((s, i) => `<option value="${i}">${s}</option>`).join('');
  // What isn't there yet must not be asked for: the page would remember it as missing.
  if (entry && has(entry.id)) view.warm(entry.id);
}

// Plays the chosen fight through unseen, and loads its arena meanwhile, so that starting it stalls on
// neither. Skipped with ?norehearsal.
async function rehearse(loaded: Sim): Promise<void> {
  if (new URLSearchParams(location.search).has('norehearsal')) return;
  const id = preferredScenario()?.id;
  if (!id || !has(id)) return;
  let opening: Snapshot | undefined;
  const effects = await loaded.rehearse(id, 0, Number(params.get('role') ?? 4),
    (s) => { opening = s; if (s.territory && s.origin) view.setArena(s.territory, new THREE.Vector3(...s.origin), 20); },
    (phase, layers, mapEffects, plays) => { view.expectArena(phase, layers, mapEffects); view.expectPlays(plays); },
    (seconds) => { status.textContent = `Rehearsing the fight… ${seconds.toFixed(0)} s${early ? SKIP : ''}`; return !hurry; }).catch((e) => { console.warn('rehearsal failed', e); return new Set<string>(); });
  view.warmEffects(effects);
  status.textContent = LOADING + (early ? SKIP : '');
  await Promise.race([view.prepared(), hurried]);
  // The opening drawn behind the menu, with the figures that stand in for models still loading.
  if (opening && !hurry) for (let n = 0; n < 3; n++) { view.update(opening, null); await nextFrame(); }
}

const nextFrame = (): Promise<unknown> => new Promise((resolve) => { requestAnimationFrame(resolve); });

// Asked while the page still prepares the fight, it starts once that is done; asked again, at once.
let early = false, hurry = false, skip = (): void => {};
const hurried = new Promise<void>((resolve) => { skip = resolve; });
async function start(watch = false): Promise<void> {
  if (!sim) {
    if (early) { hurry = true; skip(); }
    early = true;
    return;
  }
  if (!sim || !await getFiles(scenarioSelect.value)) return;
  status.textContent = 'Ready.';
  hud.clearLog();
  client.reset();
  learn.watching = watch;
  setLearning();
  const error = await sim.start(scenarioSelect.value, Number(stratSelect.value || 0), Number(seedInput.value) | 0, Number(roleSelect.value), Number(jobSelect.value), botPlays());
  if (error) { hud.addLog(`Start failed: ${error}`); return; }
  paused = false;
  $('tb-pause').classList.remove('on');
  menu.classList.add('hidden');
}

// Only the preferred fight is rehearsed. Another one's arena is prepared for all its phase could show.
function chooseFight(): void {
  fillStrats();
  if (has(scenarioSelect.value)) view.expectPhase(catalog.find((c) => c.id === scenarioSelect.value)?.phase);
}
dutySelect.addEventListener('change', () => { fillScenarios(); chooseFight(); });
scenarioSelect.addEventListener('change', chooseFight);
movementSelect.value = controls.movementType;
movementSelect.addEventListener('change', () => {
  controls.setMovementType(movementSelect.value as MovementType);
  if (movementSelect.value === 'standard') detectMasochist();
});

let masochistTimer = 0;
function detectMasochist(): void {
  const note = $('masochist');
  note.hidden = false;
  note.classList.remove('fade');
  clearTimeout(masochistTimer);
  masochistTimer = window.setTimeout(() => {
    note.classList.add('fade');
    masochistTimer = window.setTimeout(() => { note.hidden = true; }, 700);
  }, 5000);
}
roleSelect.addEventListener('change', () => fillJobs());
jobSelect.addEventListener('change', () => {
  lastJobs[roleSelect.value] = jobSelect.value;
  localStorage.setItem(LAST_JOBS, JSON.stringify(lastJobs));
  void fillHotbar();
});
mitigation.checked = localStorage.getItem('fsw.mitigation') !== 'off';
mitigation.addEventListener('change', () => {
  localStorage.setItem('fsw.mitigation', mitigation.checked ? 'on' : 'off');
  sim?.setTankMitigation(mitigation.checked);
});
const botPlays = (): boolean => autopilot.checked || learn.watching;
autopilot.addEventListener('change', () => sim?.setBotControl(botPlays()));
$('start').addEventListener('click', () => void start());
$('stop').addEventListener('click', () => { sim?.stop(); music.stop(); sounds.setPaused(true); });
volumeInput.value = String(music.volume);
volumeInput.addEventListener('input', () => music.setVolume(Number(volumeInput.value)));
const soundInput = $<HTMLInputElement>('sound-volume');
soundInput.value = String(sounds.volume);
soundInput.addEventListener('input', () => sounds.setVolume(Number(soundInput.value)));
$('pause').addEventListener('click', () => togglePause());
function reroll(): void { seedInput.value = String((Math.random() * 1e6) | 0); }
$('reroll').addEventListener('click', reroll);
$('tb-menu').addEventListener('click', () => { if (binder.open) binder.close(); else menu.classList.toggle('hidden'); });
$('tb-pause').addEventListener('click', () => { if (!binder.open) togglePause(); });
$('tb-restart').addEventListener('click', () => { if (!binder.open) void start(); });
// Not focused by a click: Space and Enter would press the button again.
$('toolbar').addEventListener('mousedown', (e) => e.preventDefault());
const hotbar = new Hotbar($('hotbar'), keys, (b) => void useAction(b));
keys.onPress = (id) => { hotbar.pressKey(id); };
keys.on('target.next', () => targeting.cycle());
keys.on('pause', () => togglePause());
keys.on('restart', () => void start());
const learn = new Learn(keys, hotbar, {
  resume: () => { if (paused) togglePause(); },
  again: () => void start(), play: () => void start(), watch: () => void start(true),
  reroll: () => { reroll(); void start(); },
  menu: () => menu.classList.remove('hidden'),
});
view.guide = learn.ground.scene;
window.addEventListener('keydown', (e) => { if (e.code === 'Escape' && !targeting.clear()) menu.classList.toggle('hidden'); });
hud.onPick((id) => { targeting.id = id; });

// The fight waits while keys are set.
let waits = false, menuWas = false;
const binder = new KeyBinder(keys, (id) => hotbar.nameOf(id), () => JOBS[Number(jobSelect.value)] ?? 'job’s', (open) => {
  $('tb-keys').classList.toggle('on', open);
  if (open) { menuWas = !menu.classList.contains('hidden'); menu.classList.add('hidden'); } else menu.classList.toggle('hidden', !menuWas);
  if (open) { waits = last?.status === 'Running' && !paused; if (waits) togglePause(); } else if (waits && paused) togglePause();
});
$('tb-keys').addEventListener('click', () => binder.toggle());
keys.listen(showKeys);
function showKeys(): void {
  for (const b of document.querySelectorAll<HTMLElement>('#toolbar [data-bind]')) b.querySelector('kbd')!.textContent = keys.label(keys.keyOf(b.dataset.bind!));
}
showKeys();

async function useAction(button: Button): Promise<void> {
  if (learn.watching) return;
  if (autopilot.checked) { hud.addLog('The autopilot is playing your seat: switch it off in the menu to press buttons.'); return; }
  const result = await sim?.useAction(button.id, targeting.id ?? 0);
  if (result) hud.addLog(result.includes(':') ? result : `You use ${result}.`);
}

function togglePause(): void {
  paused = !paused;
  sim?.setPaused(paused);
  $('tb-pause').classList.toggle('on', paused);
}

const perf = new PerfOverlay(view.renderer);
const client = new PacketClient();
client.fadeSeconds = (slot, timeline) => view.fadeSeconds(slot, timeline);
client.stateOf = (row) => view.modelState(row);
const packetLog: Packet[] = [];
(window as unknown as { __fsw: unknown }).__fsw = { perf, music, sounds, client, keys, hotbar, packetLog, view, controls, focus, get sim() { return sim; }, get last() { return last; } };

let previous = performance.now();
function loop(now: number): void {
  const dt = Math.min(0.1, (now - previous) / 1000);
  const interval = now - previous;
  previous = now;
  let update = 0;
  if (sim) {
    const mine = last?.actors?.find((a) => a.player);
    const move = controls.movement(dt, mine && !botPlays() ? mine.rot : NaN);
    last = sim.frame(dt, move.x, move.z, move.facing);
  }
  if (last) {
    // Learn Mode pauses the fight by itself.
    if (paused !== !!last.paused) { paused = !!last.paused; $('tb-pause').classList.toggle('on', paused); }
    const t0 = performance.now();
    if (last.actors) client.setParty(last.actors);
    if (last.packets) { client.apply(last.packets, last.clock); packetLog.push(...last.packets); if (packetLog.length > 2000) packetLog.splice(0, packetLog.length - 2000); }
    for (const [actor, action] of last.acted ?? []) client.act(actor, action);
    client.turn(last.clock);
    if (last.territory && last.origin) {
      view.setArena(last.territory, new THREE.Vector3(...last.origin), 20);
      // Between fights the sim holds no layers or map effects; the arena keeps its last look then.
      const idle = last.status === 'InZone' || last.status === 'Offline';
      if (!idle || !view.arenaLook) view.setArenaState(last.phase, last.layers ?? [], client.mapEffects, client.mapVersion);
    }
    view.setWaymarks(last.waymarks ?? []);
    if (last.origin) view.setBoundary(last.boundary, new THREE.Vector3(...last.origin));
    const me = last.actors?.find((a) => a.player);
    if (controls.pinnedFocus) focus.copy(controls.pinnedFocus);
    else if (me) focus.lerp(new THREE.Vector3(me.x, me.y, me.z), Math.min(1, dt * 20));
    view.update(last, me?.id ?? null, client);
    hud.target = targeting.id;
    hud.update(last, client);
    hotbar.update(last);
    learn.update(last, view.camera);
    targeting.update(last.actors ?? []);
    music.update(last);
    sounds.setPaused(!!last.paused);
    fightRunning(last.status === 'Running');
    update = performance.now() - t0;
  }
  controls.apply(view.camera, focus);
  const t1 = performance.now();
  view.render();
  perf.record({ interval, step: sim?.cost.step ?? 0, tick: last?.tickMs ?? 0, snapshot: last?.snapshotMs ?? 0, parse: sim?.cost.parse ?? 0, update, render: performance.now() - t1, bytes: sim?.cost.bytes ?? 0 }, now);
  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);

// A hidden tab gets no animation frames, but a hosted fight has to go on and a peer has to keep
// its link: step the sim on a timer instead (browsers run it at most once a second), in steps no
// longer than Frame takes.
setInterval(() => {
  if (!document.hidden || !sim) return;
  const now = performance.now();
  let left = Math.min(5, (now - previous) / 1000);
  previous = now;
  while (left > 0) {
    const step = Math.min(0.1, left);
    last = sim.frame(step, 0, 0, NaN);
    learn.hear(last);
    if (last?.packets) client.apply(last.packets, last.clock);
    left -= step;
  }
}, 250);
void boot();

// ---- Play together -------------------------------------------------------------------------
const mpRelay = $<HTMLInputElement>('mp-relay');
const mpName = $<HTMLInputElement>('mp-name');
const mpCode = $<HTMLInputElement>('mp-code');
const mpStatus = $('mp-status');
const mpMembers = $('mp-members');
const mpParams = new URLSearchParams(location.search);
mpRelay.value = localStorage.getItem('mp-relay') ?? mpParams.get('relay') ?? '';
mpName.value = localStorage.getItem('mp-name') ?? 'Web player';
if (mpParams.get('code')) mpCode.value = mpParams.get('code')!;
let mpWasRunning = false;
let mpClaimed = '';

function mpRemember(): void {
  localStorage.setItem('mp-relay', mpRelay.value.trim());
  localStorage.setItem('mp-name', mpName.value.trim());
}

function mpResult(error: string): void {
  if (error) hud.addLog(`Multiplayer: ${error}`);
  mpClaimed = '';
  renderMp();
}

$('mp-host').addEventListener('click', async () => {
  if (!sim || !mpRelay.value.trim()) return;
  mpRemember();
  mpResult(await sim.mpHost(mpRelay.value.trim(), mpName.value.trim() || 'Web player'));
});
$('mp-join').addEventListener('click', async () => {
  if (!sim || !mpRelay.value.trim() || !mpCode.value.trim()) return;
  mpRemember();
  mpResult(await sim.mpJoin(mpRelay.value.trim(), mpCode.value.trim().toUpperCase(), mpName.value.trim() || 'Web player'));
});
$('mp-leave').addEventListener('click', () => { sim?.mpLeave(); renderMp(); });
for (const pick of [roleSelect, jobSelect]) pick.addEventListener('change', () => { if (sim?.mpState().inSession) sim.mpClaim(Number(roleSelect.value), Number(jobSelect.value)); });

function renderMp(): void {
  if (!sim) return;
  const s = sim.mpState();
  // Once the relay has said who we are, take the seat picked above.
  if (s.inSession && s.connected && s.members.some((m) => m.me) && mpClaimed !== roleSelect.value && s.myRole !== ROLES[Number(roleSelect.value)]) {
    mpClaimed = roleSelect.value;
    sim.mpClaim(Number(roleSelect.value), Number(jobSelect.value));
  }
  const state = !s.inSession ? 'Not in a session.'
    : s.reconnecting ? 'Reconnecting…'
    : !s.code ? 'Connecting…'
    : s.isHost ? `Hosting · code ${s.code}` : s.waitingForHost ? `Joining ${s.code}…` : `In ${s.code}`;
  mpStatus.textContent = [state, s.waitingOn ? `waiting on ${s.waitingOn}` : '', s.error ?? ''].filter(Boolean).join(' · ');
  mpMembers.innerHTML = '';
  for (const m of s.members) {
    const li = document.createElement('li');
    li.textContent = `${m.role ? ROLE_SHORT[m.role] : '—'} ${m.name}${m.host ? ' (host)' : ''}`;
    if (m.me) li.className = 'me';
    mpMembers.appendChild(li);
  }
  for (const id of ['mp-host', 'mp-join']) ($(id) as HTMLButtonElement).disabled = s.inSession;
  ($('mp-leave') as HTMLButtonElement).disabled = !s.inSession;
  ($('start') as HTMLButtonElement).disabled = s.inSession && !s.isHost;
  // A peer's fight starts when the host's does: get the menu out of the way.
  showLearning();
  const running = s.inSession && !s.isHost && !!last?.scenario && (last.status === 'Running');
  if (running && !mpWasRunning) menu.classList.add('hidden');
  if (running && !mpWasRunning && last?.scenario && !has(last.scenario)) hud.addLog('Your browser doesn’t have all of this fight’s files. Get them with “Fights in this browser…” in the menu, then join again.');
  mpWasRunning = running;
}
setInterval(renderMp, 500);
