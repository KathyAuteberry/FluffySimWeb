import { initAssets, OWN_FILES_ONLY } from './assets';
import { registerAssetWorker } from './extract';
import { Library } from './library';
import { getFight, openLibrary } from './library-ui';
import { params, resumeWith } from './resume';
import { keepLast, lastStrat, loadLast } from './last';
import { fightRunning } from './store';
import { Targeting } from './targeting';
import * as THREE from 'three';
import { Sim } from './sim';
import { SceneView } from './scene';
import { Controls, type MovementType } from './input';
import { Walk } from './walk';
import { esc } from './escape';
import { fightNamed, linkTo, readLink, writeSet } from './links';
import { Seeds } from './seed';
import { Settings } from './settings';
import { Hud } from './hud';
import { Placing, type Spot } from './placing';
import { Hotbar, type Button } from './hotbar';
import { KeyBinder } from './keybind';
import { Keys } from './keys';
import { Learn } from './learn';
import { Lobby, pageWords } from './lobby';
import { loadGameData } from './gamedata';
import { onLanguage, t } from './i18n';
import { jobName } from './names';
import { dutyName, fightName, simText } from './simtext';
import { hostPickMissing, hostPickNotOffered, namedNotOffered, onMenu } from './offer';
import { Pace } from './pace';
import { JOBS, JOBS_OF_ROLE, ROLES, ROLE_SHORT } from './roles';
import type { CatalogEntry, Packet, Snapshot } from './types';
import { PacketClient } from './client';
import { Chat } from './chat';
import './chat.css';
import { ModelLibrary } from './models';
import { PerfOverlay } from './perf';
import { Music } from './audio';
import { Sounds } from './sounds';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $('load-status');
// What the line under the menu says, asked again when the language changes.
let telling = (): string => t('Loading…');
let pace: Pace | null = null, after = (): string => '';
function tell(what: () => string, how: Pace | null = null, then = (): string => ''): void { telling = what; pace = how; after = then; say(); }
function say(): void {
  const now = pace?.look(), bar = $<HTMLProgressElement>('load-bar');
  status.textContent = telling() + (!now ? '' : ` ${now.percent}%` + (now.seconds ? t(' · about {n} s left', { n: now.seconds }) : '')) + (now && after() ? ' ·' : '') + after();
  bar.hidden = !now;
  if (now) bar.value = now.percent;
}
onLanguage(say);
setInterval(() => { if (pace) say(); }, 250);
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
  if (answer === 'reload') resumeWith({ scenario: id, strat: stratSelect.value, seed: seedInput.value, set: writeSet(settings.changed), role: roleSelect.value, job: jobSelect.value, autostart: '', ...(autopilot.checked ? { autopilot: '' } : {}) });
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
const targeting = new Targeting($('view'), $('overlay'), view.camera, view.scene, (a) => view.hides(a));
const DEFAULT_SCENARIO = 'Crystallize Time', DEFAULT_ID = 'Futures Rewritten (Ultimate) — P4 Crystallize Time';
const LOADING = (): string => t('Preparing the fight…'), SKIP = (): string => t(' Press Start again to skip.'), READY = (): string => t('Ready.');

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
    const [loaded] = await Promise.all([Sim.load((text) => tell(() => text)), loadGameData(), models.load(), music.load(), sounds.load()]);
    // The older scenarios FluffySim remade stay out of the menu.
    const all = await loaded.catalog(), meant = fightNamed(params, all);
    if (meant) params.set('scenario', meant);
    const wanted = params.get('scenario');
    catalog = all.filter((c) => onMenu(c, OWN_FILES_ONLY, wanted));
    await loaded.setPlayable(OWN_FILES_ONLY ? catalog.map((c) => c.id) : null);
    const notThere = wanted && !catalog.some((c) => c.id === wanted) ? () => namedNotOffered(wanted) : null;
    await rehearse(loaded);
    sim = loaded;
    sim.setTankMitigation(mitigation.checked);
    fillMenus();
    tell(notThere ?? LOADING, notThere ? null : preparing());
    if (notThere) hud.addLog(notThere);
    void view.prepared().then(() => { if (telling === LOADING) tell(READY); });
    // ?autostart lets the page start straight into a run, for automated checks and bookmarks.
    if ((params.has('autostart') && !notThere) || early) void start();
  } catch (e) {
    console.error(e);
    tell(() => t('Failed to load: {why}', { why: (e as Error).message }));
  }
}

const lastPlayed = loadLast();
function preferredScenario(): CatalogEntry | undefined {
  return catalog.find((c) => c.id === params.get('scenario'))
    ?? catalog.find((c) => c.id === lastPlayed.fight && has(c.id))
    ?? (library && !library.ready(DEFAULT_ID) ? catalog.find((c) => library!.chosen.has(c.id) && library!.ready(c.id)) : undefined)
    ?? catalog.find((c) => c.type.includes('FruNative.CrystallizeTime'))
    ?? catalog.find((c) => c.name.includes(DEFAULT_SCENARIO));
}

function fillMenus(): void {
  const duties = [...new Set(catalog.map((c) => c.duty))];
  dutySelect.innerHTML = duties.map((d) => `<option value="${esc(d)}">${esc(dutyName(d))}</option>`).join('');
  const preferred = preferredScenario();
  if (preferred) dutySelect.value = preferred.duty;
  fillScenarios();
  if (preferred) scenarioSelect.value = preferred.id;
  roleSelect.innerHTML = ROLES.map((r, i) => `<option value="${i}">${ROLE_SHORT[r]}</option>`).join('');
  const named = catalog.find((c) => c.id === params.get('scenario')), link = readLink(params, named, Object.values(ROLE_SHORT));
  roleSelect.value = String(link.role ?? lastPlayed.role ?? 4);
  fillJobs(params.get('job'));
  seedInput.value = link.seed ?? '';
  showSeed();
  autopilot.checked = params.has('autopilot');
  if (named && (link.own || link.set)) settings.fromLink(named.id, link.own ?? link.set!);
  fillStrats(link.strat ?? lastStrat(lastPlayed, preferred));
  $('link-note').textContent = link.notes.join(' ');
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
    opt.textContent = `${fightName(entry.name)}${entry.learn ? `  · ${t('Learn')}` : ''}${has(entry.id) ? '' : '  ⇣'}`;
    group.appendChild(opt);
  }
  markUnplayable(sim?.mpState().unplayable);
}

// What someone in the room can't play is greyed out for the host.
function markUnplayable(why: Record<string, string> = {}): void {
  for (const opt of scenarioSelect.options) {
    opt.disabled = !!why[opt.value];
    opt.title = why[opt.value] ? simText(why[opt.value]) : has(opt.value) ? '' : t('Its files are made from your game when you first start it');
  }
}

// The menus in another language, or with the names that have just come: the same choices stay chosen.
onLanguage(() => {
  if (!catalog.length) return;
  for (const o of dutySelect.options) o.textContent = dutyName(o.value);
  const id = scenarioSelect.value;
  fillScenarios();
  scenarioSelect.value = id;
  for (const o of jobSelect.options) o.textContent = jobName(Number(o.value), JOBS[Number(o.value)]);
  showLearning();
  renderMp();
});

// The seat's jobs, the one played there last first picked.
const LAST_JOBS = 'fsw.jobs';
const lastJobs = JSON.parse(localStorage.getItem(LAST_JOBS) ?? '{}') as Record<string, string>;
function fillJobs(wanted?: string | null): void {
  const jobs = JOBS_OF_ROLE[Number(roleSelect.value)];
  jobSelect.innerHTML = jobs.map((j) => `<option value="${j}">${esc(jobName(j, JOBS[j]))}</option>`).join('');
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
  $('learn-hint').textContent = !there ? t('FluffySim has no Learn Mode for this mechanic yet.') : !alone ? t('Learn Mode is for playing alone.') : '';
}
for (const e of [learnOn, playOn, learnPause, learnSlow]) e.addEventListener('change', () => {
  localStorage.setItem('fsw.learn', JSON.stringify({ on: learnOn.checked, pause: learnPause.checked, slow: learnSlow.checked }));
  showLearning();
});

function fillStrats(wanted?: number): void {
  showLearning();
  void fillHotbar();
  const entry = catalog.find((c) => c.id === scenarioSelect.value);
  stratSelect.innerHTML = (entry?.strats ?? []).map((s, i) => `<option value="${i}">${s}</option>`).join('');
  settings.show(wanted);
  // What isn't there yet must not be asked for: the page would remember it as missing.
  if (entry && has(entry.id)) view.warm(entry.id);
}

// Plays the chosen fight through unseen, and loads its arena meanwhile, so that starting it stalls on
// neither. Skipped with ?norehearsal.
async function rehearse(loaded: Sim): Promise<void> {
  if (new URLSearchParams(location.search).has('norehearsal')) return;
  const id = preferredScenario()?.id;
  if (!id || !has(id)) return;
  let opening: Snapshot | undefined, played = 0;
  const lasts = await view.lasts(id);
  const how = new Pace(() => (lasts ? played / lasts : null));
  const effects = await loaded.rehearse(id, 0, Number(params.get('role') ?? lastPlayed.role ?? 4),
    (s) => { opening = s; if (s.territory && s.origin) view.setArena(s.territory, new THREE.Vector3(...s.origin), 20); },
    (phase, weather, layers, mapEffects, plays) => { view.expectArena(phase, weather, layers, mapEffects); view.expectPlays(plays); },
    (seconds) => { played = seconds; if (pace !== how) tell(() => t('Rehearsing the fight…'), how, () => (early ? SKIP() : '')); return !hurry; }).catch((e) => { console.warn('rehearsal failed', e); return new Set<string>(); });
  rehearsed = id;
  view.warmEffects(effects);
  tell(LOADING, preparing(), () => (early ? SKIP() : ''));
  await Promise.race([view.prepared(), hurried]);
  // The opening drawn behind the menu, with the figures that stand in for models still loading.
  if (opening && !hurry) for (let n = 0; n < 3; n++) { view.update(opening, null); await nextFrame(); }
}

const preparing = (): Pace => new Pace(view.preparing());
const nextFrame = (): Promise<unknown> => new Promise((resolve) => { requestAnimationFrame(resolve); });

// Asked while the page still prepares the fight, it starts once that is done; asked again, at once.
let refusal: (() => string) | null = null;
let early = false, hurry = false, skip = (): void => {};
const hurried = new Promise<void>((resolve) => { skip = resolve; });

// Only the fight the page opens with is rehearsed. Another one waits for its arena and its pictures: started
// without them, its markers came up late and unfinished. Asked again, it starts at once.
const prepared = new Set<string>();
let rehearsed = '';
let skipPreparing: (() => void) | null = null;
// The next fight's arena is up already, so the fight still shown must not bring its own back.
let arenaHeld: { from: string | undefined } | null = null;
async function prepare(): Promise<void> {
  if (hurry) { hurry = false; return; }
  for (let id = scenarioSelect.value; !prepared.has(id) || last?.scenario !== id && arenaHeld?.from !== last?.scenario; id = scenarioSelect.value) {
    tell(LOADING, preparing(), SKIP);
    const skipped = new Promise<void>((resolve) => { skipPreparing = resolve; });
    if (last?.scenario !== id) arenaHeld = { from: last?.scenario };
    view.warm(id);
    if (id !== rehearsed) expectFight(id);
    try { await Promise.race([view.openArena(id).then(() => view.prepared()), skipped]); } finally { skipPreparing = null; }
    prepared.add(id);
  }
}

// `same`: the last run's seed once more.
async function start(watch = false, same = false): Promise<void> {
  if (!sim) {
    if (early) { hurry = true; skip(); }
    early = true;
    return;
  }
  if (skipPreparing) { skipPreparing(); return; }
  const room = sim.mpState();
  // Restarting would clear the guest's own view of the fight that goes on.
  if (room.inSession && !room.isHost) { hud.addLog(() => simText('Only the host starts the fight.'), true); return; }
  if (!await getFiles(scenarioSelect.value)) return;
  await prepare();
  tell(READY);
  hud.clearLog();
  client.reset();
  learn.watching = watch;
  setLearning();
  const seed = seeds.next(seedInput.value, same);
  const error = pageWords(await sim.start(scenarioSelect.value, Number(stratSelect.value || 0), seed, Number(roleSelect.value), Number(jobSelect.value), botPlays()));
  if (error) {
    hud.addLog(() => t('Start failed: {why}', { why: simText(error) }), true);
    tell(refusal = () => simText(error));
    arenaHeld = null;
    menu.classList.remove('hidden');
    return;
  }
  keepLast({ fight: scenarioSelect.value, strat: catalog.find((c) => c.id === scenarioSelect.value)?.strats[Number(stratSelect.value || 0)], role: Number(roleSelect.value) });
  seeds.last = seed;
  showSeed();
  mpStarting = sim.mpState().inSession;
  paused = false;
  $('tb-pause').classList.remove('on');
  menu.classList.add('hidden');
}

// Only the preferred fight is rehearsed. Another one's arena is prepared for all its phase could show.
function expectFight(id: string): void { view.expectPhase(id, catalog.find((c) => c.id === id)?.phase); }
function chooseFight(): void {
  $('link-note').textContent = '';
  fillStrats();
  if (has(scenarioSelect.value)) expectFight(scenarioSelect.value);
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
roleSelect.addEventListener('change', () => { fillJobs(); settings.refresh(); });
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
const seeds = new Seeds();
// Beside the field: back to random, or the last run's seed kept.
function showSeed(): void {
  const button = $('reroll'), pinned = seedInput.value !== '';
  button.hidden = !pinned && seeds.last === null;
  button.textContent = pinned ? `🎲 ${t('Random')}` : t('Keep {seed}', { seed: seeds.last! });
  button.title = t(pinned ? 'A new seed for every start' : 'The last run’s seed. Keep it to play the same run again');
}
$('reroll').addEventListener('click', () => { seedInput.value = seedInput.value !== '' || seeds.last === null ? '' : String(seeds.last); showSeed(); });
seedInput.addEventListener('input', showSeed);
onLanguage(showSeed);
const settings: Settings = new Settings({
  sim: () => sim, fight: () => catalog.find((c) => c.id === scenarioSelect.value), seat: () => Number(roleSelect.value), strat: stratSelect,
  say: (text, too) => { $('link-note').textContent = `${too ? $('link-note').textContent : ''} ${text}`.trim(); hud.addLog(text); },
});
$('copy-link').addEventListener('click', () => void copyLink());
async function copyLink(): Promise<void> {
  const fight = catalog.find((c) => c.id === scenarioSelect.value), field = $<HTMLInputElement>('link-text'), button = $('copy-link');
  if (!fight) return;
  field.value = linkTo(location.origin + location.pathname, catalog, {
    fight, strat: Number(stratSelect.value), seed: seedInput.value, set: settings.changed,
    seat: $<HTMLInputElement>('link-seat').checked ? ROLE_SHORT[ROLES[Number(roleSelect.value)]] : undefined,
  });
  const copied = await navigator.clipboard?.writeText(field.value).then(() => true, () => false) ?? false;
  field.hidden = false;
  field.select();
  const text = button.textContent;
  button.textContent = t(copied ? 'Copied' : 'Copy it from below');
  setTimeout(() => { button.textContent = text; }, 1500);
}
$('tb-menu').addEventListener('click', () => { if (binder.open) binder.close(); else menu.classList.toggle('hidden'); });
$('tb-pause').addEventListener('click', () => { if (!binder.open) togglePause(); });
$('tb-restart').addEventListener('click', () => { if (!binder.open) void start(); });
// Not focused by a click: Space and Enter would press the button again.
$('toolbar').addEventListener('mousedown', (e) => e.preventDefault());
const hotbar = new Hotbar($('hotbar'), keys, (b) => void useAction(b));
keys.onPress = (id) => { hotbar.pressKey(id); };
keys.on('target.next', () => targeting.cycle());
keys.on('pause', () => togglePause());
const chat = new Chat(keys, () => sim, { on: () => controls.cammy, set: (on) => { controls.cammy = on; }, say: (text) => hud.addLog(text) });
keys.on('chat', () => chat.write());
keys.on('restart', () => { if (!chat.writeAsGuest()) void start(false, !!last?.learn?.report); });
const learn = new Learn(keys, hotbar, {
  resume: () => { if (paused) togglePause(); },
  again: () => void start(false, true), play: () => void start(false, true), watch: () => void start(true, true),
  reroll: () => { seedInput.value = ''; void start(); },
  menu: () => menu.classList.remove('hidden'),
});
view.guide = learn.ground.scene;
window.addEventListener('keydown', (e) => { if (!placing.key(e.code) && e.code === 'Escape' && !targeting.clear()) menu.classList.toggle('hidden'); });
hud.onPick((id) => { targeting.id = id; });

// The fight waits while keys are set.
let waits = false, menuWas = false;
const binder = new KeyBinder(keys, (id) => hotbar.nameOf(id), () => { const job = Number(jobSelect.value); return JOBS[job] ? jobName(job, JOBS[job]) : t('job’s'); }, (open) => {
  $('tb-keys').classList.toggle('on', open);
  hotbar.edit(open);
  if (open) { menuWas = !menu.classList.contains('hidden'); menu.classList.add('hidden'); } else menu.classList.toggle('hidden', !menuWas);
  if (open) { waits = last?.status === 'Running' && !paused; if (waits) togglePause(); } else if (waits && paused) togglePause();
}, () => hotbar.resetPlaces());
hotbar.moved = (text) => binder.say(text);
$('tb-keys').addEventListener('click', () => binder.toggle());
keys.listen(showKeys);
function showKeys(): void {
  for (const b of document.querySelectorAll<HTMLElement>('#toolbar [data-bind]')) b.querySelector('kbd')!.textContent = keys.label(keys.keyOf(b.dataset.bind!));
}
showKeys();

// An action placed on the ground: its circle follows the mouse until a click or the same button places it.
let pointer: { x: number; y: number } | null = null;
const placing = new Placing((id, spot) => void fire(id, spot));
const pointed = (): Spot | null => pointer && view.groundAt(pointer.x, pointer.y);
const standing = (): Spot | null => { const me = last?.actors?.find((a) => a.player); return me ? { x: me.x, z: me.z } : null; };
// The click that places or cancels is nobody else's: neither the camera nor the target hears of it until the button is up.
let taken = -1;
const overFight = (e: Event): boolean => e.target === view.renderer.domElement || $('overlay').contains(e.target as Node);
const settle = (button: number): boolean => placing.click(button, standing(), pointed());
window.addEventListener('pointermove', (e) => {
  pointer = { x: e.clientX, y: e.clientY };
  if (taken >= 0) e.stopImmediatePropagation();
  // A second button while one is held down comes as a move.
  else if (placing.active && overFight(e) && e.button >= 0 && e.buttons & (e.button === 2 ? 2 : 1)) settle(e.button);
}, true);
window.addEventListener('pointerdown', (e) => {
  pointer = { x: e.clientX, y: e.clientY };
  if (!placing.active || !overFight(e) || !settle(e.button)) return;
  taken = e.button; e.preventDefault(); e.stopImmediatePropagation();
}, true);
window.addEventListener('pointerup', (e) => { if (taken >= 0) { taken = -1; e.stopImmediatePropagation(); dropClick = performance.now(); } }, true);
let dropClick = -Infinity;
window.addEventListener('click', (e) => { if (performance.now() - dropClick < 50 && overFight(e)) e.stopImmediatePropagation(); dropClick = -Infinity; }, true);
window.addEventListener('blur', () => { taken = -1; });
function showAim(): void {
  const me = last?.actors?.find((a) => a.player);
  if (placing.active && (!me || me.hp <= 0 || last?.status !== 'Running' || botPlays())) placing.cancel();
  view.aimAt(placing.spot(standing(), pointed()), placing.ground?.radius);
  $('aim-mode').hidden = $('aim-hint').hidden = !placing.active;
}

async function useAction(button: Button): Promise<void> {
  if (learn.watching) return;
  if (autopilot.checked) { hud.addLog(() => t('The autopilot is playing your seat: switch it off in the menu to press buttons.')); return; }
  const ground = placing.button === button.id ? null : await sim?.ground(button.id) ?? null;
  if (!placing.press(button.id, ground, standing(), pointed())) await fire(button.id, null);
}

async function fire(id: number, spot: Spot | null): Promise<void> {
  const result = await sim?.useAction(id, targeting.id ?? 0, spot);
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
client.warpsOut = (row) => view.warpsOut(row);
const packetLog: Packet[] = [];
(window as unknown as { __fsw: unknown }).__fsw = { perf, music, sounds, client, keys, hotbar, packetLog, view, controls, focus, get sim() { return sim; }, get last() { return last; } };

const walk = new Walk();
const FOLLOW = 0.05;
const spot = new THREE.Vector3();
// The camera comes after the player, the same at every frame rate.
function follow(who: { x: number; y: number; z: number }, dt: number): void { focus.lerp(spot.set(who.x, who.y, who.z), 1 - Math.exp(-dt / FOLLOW)); }
let previous = performance.now(), together = false;
function loop(now: number): void {
  const dt = Math.min(0.1, (now - previous) / 1000);
  const interval = now - previous;
  previous = now;
  let update = 0;
  if (sim) {
    const mine = last?.actors?.find((a) => a.player);
    const move = controls.movement(dt, mine && !botPlays() ? mine.rot : NaN);
    last = sim.frame(dt, move.x, move.z, move.facing);
    if (leftUnoffered(last?.scenario)) last = null;
  }
  if (last) {
    // The host has started: out of the way at once, before anything is loaded.
    if (last.together && !together) { menuWas = false; menu.classList.add('hidden'); }
    together = !!last.together;
    // Learn Mode pauses the fight by itself.
    if (paused !== !!last.paused) { paused = !!last.paused; $('tb-pause').classList.toggle('on', paused); }
    const t0 = performance.now();
    if (last.actors) client.setParty(last.actors);
    // The client adds an action's extra time to its bar alone: the hit still lands at the cast's own end.
    for (const { cast } of last.actors ?? []) if (cast) cast.bar = cast.total + (view.castExtra(cast.action) ?? 0) / 10;
    if (last.packets) { client.apply(last.packets, last.clock); packetLog.push(...last.packets); if (packetLog.length > 2000) packetLog.splice(0, packetLog.length - 2000); }
    for (const acted of last.acted ?? []) client.act(acted);
    client.turn(last.clock);
    if (arenaHeld && last.scenario !== arenaHeld.from) arenaHeld = null;
    if (last.territory && last.origin && !arenaHeld) {
      view.setArena(last.territory, new THREE.Vector3(...last.origin), 20);
      // Between fights the sim holds no layers or map effects; the arena keeps its last look then.
      const idle = last.status === 'InZone' || last.status === 'Offline';
      if (!idle || !view.arenaLook) view.setArenaState(last.phase, client.weather.id, last.layers ?? [], client.mapEffects, client.mapVersion);
    }
    view.setWaymarks(last.waymarks ?? []);
    showAim();
    if (last.origin) view.setBoundary(last.boundary, new THREE.Vector3(...last.origin));
    const me = last.actors?.find((a) => a.player);
    // Only the picture: everything else goes by the sim's own place.
    let shown = last;
    if (me && sim && !botPlays()) {
      const drawn = { ...me, ...walk.place(me, dt, sim.answered, sim.underway, last.speed ?? 1, !!last.paused) };
      shown = { ...last, actors: last.actors!.map((a) => (a === me ? drawn : a)) };
      if (!controls.pinnedFocus) follow(drawn, dt);
    } else {
      walk.reset();
      if (me && !controls.pinnedFocus) follow(me, dt);
    }
    if (controls.pinnedFocus) focus.copy(controls.pinnedFocus);
    view.update(shown, me?.id ?? null, client);
    hud.target = targeting.id;
    hud.update(last, client);
    hotbar.update(last);
    learn.update(last, view.camera);
    targeting.update(last.actors ?? []);
    music.update(last);
    sounds.setPaused(!!last.paused);
    fightRunning(last.status === 'Running');
    if (settings.runEnded(last.status, !last.together && !last.learn && !learn.watching)) void start();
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
    if (leftUnoffered(last?.scenario)) { last = null; break; }
    learn.hear(last);
    if (last?.packets) client.apply(last.packets, last.clock);
    left -= step;
  }
}, 250);
void boot();

// ---- Play together -------------------------------------------------------------------------
const SEAT_ANSWER_MS = 2000;
let mpStarting = false, mpInSession = false, mpWaited = '', mpSeated = '', mpWasRunning = false, mpAsked = 0, mpLeft: (() => string) | null = null, warmedPick = '';

// A guest follows the host's choice, and the host may be a plugin or a development copy with fights
// this version doesn't offer. The guest leaves rather than join one. True once it has.
function leftUnoffered(id: string | null | undefined): boolean {
  if (!sim || !id || catalog.some((c) => c.id === id)) return false;
  const s = sim.mpState();
  if (!s.inSession || s.isHost) return false;
  if (!mpLeft) {
    mpLeft = () => hostPickNotOffered(id, true);
    sim.mpLeave();
    client.reset();
    music.stop();
    sounds.setPaused(true);
    hud.addLog(mpLeft);
    menu.classList.remove('hidden');
    $<HTMLDetailsElement>('mp-box').open = true;
  }
  return true;
}
function mpResult(error: string): void {
  if (error) hud.addLog(() => t('Multiplayer: {what}', { what: simText(error) }));
  renderMp();
}
const lobby = new Lobby(new URLSearchParams(location.search), {
  host: async (relay, name) => { mpLeft = null; if (sim) mpResult(await sim.mpHost(relay, name)); },
  join: async (relay, code, name) => { mpLeft = null; if (sim) mpResult(await sim.mpJoin(relay, code, name)); },
  leave: () => { sim?.mpLeave(); renderMp(); },
  take: (seat) => { roleSelect.value = String(seat); fillJobs(); mpClaim(); },
  standUp: () => { sim?.mpRelease(); renderMp(); },
});
// A closed or reloaded page would keep its seat: the server tells the host only of those who say they leave.
let leftOnHide = false;
window.addEventListener('pagehide', () => { leftOnHide = !!sim?.mpState().inSession; sim?.mpLeave(); });
// Going back to the page can bring it back as it was, but out of its room.
window.addEventListener('pageshow', (e) => { if (e.persisted && leftOnHide) location.reload(); });
function mpClaim(): void { mpAsked = performance.now(); sim?.mpClaim(Number(roleSelect.value), Number(jobSelect.value)); }
// Another job in the same seat.
jobSelect.addEventListener('change', () => { if (sim?.mpState().myRole) mpClaim(); });

// A guest's own preparing: the host can start before it is done.
let mpLoading: object | null = null;
function loadPick(id: string): void {
  const mine = mpLoading = {};
  tell(LOADING, preparing());
  view.warm(id);
  expectFight(id);
  if (!last?.territory) arenaHeld = { from: last?.scenario };
  void (last?.territory ? Promise.resolve() : view.openArena(id)).then(() => view.prepared()).then(() => {
    if (mpLoading && mpLoading !== mine) return;
    mpLoading = null;
    if (telling === LOADING && !skipPreparing) tell(READY);
    renderMp();
  }).catch((e) => {
    console.warn('preparing the host\'s fight', e);
    if (mpLoading !== mine) return;
    mpLoading = null;
    if (telling === LOADING && !skipPreparing) tell(READY);
    renderMp();
  });
}
function renderMp(): void {
  if (!sim) return;
  const s = sim.mpState(), fight = catalog.find((c) => c.id === (s.isHost ? scenarioSelect.value : s.scenario));
  const refused = s.inSession && !s.isHost && s.scenario && !fight;
  if (refused && s.started) leftUnoffered(s.scenario);
  // The host doesn't wait for a guest's arena and pictures, so they load as soon as the fight is picked. In a
  // duty already, the guest keeps its arena until the next one starts.
  if (s.inSession && !s.isHost && fight && fight.id !== warmedPick && has(fight.id)) loadPick(warmedPick = fight.id);
  lobby.render(s, fight?.seats, mpLeft?.() || (s.missing ? hostPickMissing(s.missing) : refused ? hostPickNotOffered(s.scenario!, false) : simText(s.unplayable?.[scenarioSelect.value] ?? '')), !!mpLoading);
  markUnplayable(s.unplayable);
  if (s.inSession && s.isHost && !s.started && !s.checking && scenarioSelect.value && s.scenario !== scenarioSelect.value) sim.mpChoose(scenarioSelect.value);
  if (!s.inSession && mpInSession) { arenaHeld = null; warmedPick = ''; mpLoading = null; }
  // Why the last start failed stands until somebody moves.
  const seated = s.members.map((m) => m.role).join();
  if (seated !== mpSeated && refusal && telling === refusal) { tell(READY); refusal = null; }
  mpSeated = seated;
  // The seat above shows the one the host's list gives: a claim can be refused, and the host can move people.
  if (s.inSession && s.myRole && performance.now() - mpAsked > SEAT_ANSWER_MS && s.myRole !== ROLES[Number(roleSelect.value)]) {
    roleSelect.value = String(ROLES.indexOf(s.myRole as typeof ROLES[number]));
    fillJobs();
    mpClaim();
  }
  menu.classList.toggle('together', s.inSession);
  menu.classList.toggle('guest', s.inSession && !s.isHost);
  if (s.inSession && !mpInSession) $<HTMLDetailsElement>('mp-box').open = true;
  // Ended by the host or the relay: say so, and give the menu back.
  if (!s.inSession && mpInSession && s.error) { const why = s.error; hud.addLog(() => t('Multiplayer: {what}', { what: simText(why) })); menu.classList.remove('hidden'); }
  mpInSession = s.inSession;
  roleSelect.disabled = s.inSession;
  roleSelect.title = s.inSession ? t('Take a seat under “Play together”') : '';
  ($('start') as HTMLButtonElement).disabled = s.inSession && !s.isHost;
  showLearning();
  settings.look(s);
  // A start the others or the relay turned down brings the menu back, with the reason in it.
  if (mpStarting && s.waitingOn && s.waitingOn !== mpWaited) { const who = s.waitingOn; hud.addLog(() => t('Waiting for {who}…', { who })); }
  mpWaited = s.waitingOn ?? '';
  if (s.started || !s.inSession) mpStarting = false;
  else if (mpStarting && s.error && !s.waitingOn && !s.checking) { mpStarting = false; menu.classList.remove('hidden'); }
  const running = s.inSession && !s.isHost && !!last?.scenario && last.status === 'Running';
  if (running && !mpWasRunning && last?.scenario && !has(last.scenario)) hud.addLog(() => t('Your browser doesn’t have all of this fight’s files. Get them with “Fights in this browser…” in the menu, then join again.'));
  mpWasRunning = running;
}
setInterval(renderMp, 500);
