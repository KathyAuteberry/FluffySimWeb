import { t } from './i18n';
import { DIMMED, FAR_HAZE, FAR_REACH, FIGURES, INDOORS, LAMPS, METALS, PRESET, SHADES, SKIES, VOIDS } from './looks';
import { npcName } from './names';
import * as THREE from 'three';
import type { Actor, Snapshot, Waymark } from './types';
import { buildOmen, disposeGroup, shapeForAction, shapeForVfx } from './omen';
import { JOBS_OF_ROLE, ROLES, ROLE_SHORT, roleColor } from './roles';
import type { PacketClient } from './client';
import { played, type GroupPlays } from './groups';
import { Warmer } from './warm';
import { BodyFade, showParts, shownParts, type ModelLibrary } from './models';
import { iconUrl, markerIconUrl } from './gamedata';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type ArenaParts, loadArenaFile } from './arenafile';
import { otherPhase, phaseWeathers, NEVER_SHOWN, SHOWN_TOO } from './arenas';
import { poseLikeHavok } from './bones';
import { fogMaterial, fogWantsDepth, lightBackdrop, runBackdrop, shaftMaterial, type BackdropData } from './backdrop';
import { lightByLamps, takeLamps, type Lamp } from './lamps';
import { Sky, type WeatherLook } from './sky';
import { SceneEffects, tethers } from './effects';
import { ScreenPipeline } from './screenfx';
import { Glows } from './glows';
import { effectLight, NUMBERS, softDepth } from './vfx';

interface ActorView {
  key: string;
  root: THREE.Group;
  body: THREE.Mesh;
  ring: THREE.Mesh | null;
  label: HTMLDivElement;
  marker: HTMLImageElement | null;
  anim: ActorAnimation | null;
  fade?: BodyFade;
  limits: Set<number>; // The limit breaks whose motions it has.
  person?: THREE.Object3D; // A party member's body.
  model: THREE.Object3D | null; parts: string; // The switched parts it shows.
  speed: number; thrown: number;
  lift: number; floating: number; // How far up it is, 0 on the ground and 1 at the height a status holds it at, in metres.
  measured?: { height: number; at: number };
  bones?: { mesh: THREE.SkinnedMesh; byName: Map<string, THREE.Bone> };
}

// Plays an actor's battle animations: idle, run and death from the resident set, the cast loop
// a cast bar names, and an action's release once it resolves.
const BLEND = 0.2;
const UNLIT = [{ state: 0, at: 0 }, { state: 0, at: 0 }];
// A bind point's bone "n_hara_noanim_trans": where n_hara rests, whatever the animation does (UNVERIFIED).
const STILL = '_noanim_trans';
const bindMatrix = new THREE.Matrix4();

// Floating Fetters, whose parameter is how high it holds its bearer, in centimetres. Read off a recording, as is
// the time they take to rise and to come down.
const FLOATING = 2304, FLOAT_SECONDS = 1.15;

// ModelState → the idle it stands for, as the game's BNpcState rows pair them; 11 is the plain one.
const STATE_IDLES: Record<number, string> = { 4: '_idle_sp1', 5: '_idle_sp2', 6: '_idle_sp3', 7: '_idle_sp4', 8: '_idle_sp1_high', 9: '_idle_sp2_high', 10: '_idle_sp3_high', 27: '_idle_sp1', 28: '_idle_sp2' };

const floatHeight = (view: ActorView): number => THREE.MathUtils.smoothstep(view.lift, 0, 1) * view.floating;

class ActorAnimation {
  private readonly mixer: THREE.AnimationMixer;
  private current: string | null = null;
  private oneShot: string | null = null;
  private castStage: 'start' | 'loop' | null = null;
  private action: THREE.AnimationAction | null = null;

  constructor(private readonly object: THREE.Object3D, private readonly clips: THREE.AnimationClip[]) {
    this.clips = [...clips];
    poseLikeHavok(object, clips);
    this.mixer = new THREE.AnimationMixer(object);
    this.mixer.addEventListener('finished', () => {
      if (this.current === '_ded') return;
      if (this.oneShot) this.oneShot = null;
      else if (this.castStage === 'start' && this.looped) this.castStage = 'loop';
      else return; // UNVERIFIED: a cast without a loop holds its last frame.
      this.current = null;
    });
  }

  private readonly found = new Map<string, THREE.AnimationClip | undefined>();
  private clip(suffix: string): THREE.AnimationClip | undefined {
    if (!this.found.has(suffix)) this.found.set(suffix, this.clips.find((c) => c.name.endsWith(suffix)));
    return this.found.get(suffix);
  }

  add(clips: THREE.AnimationClip[]): void {
    poseLikeHavok(this.object, clips);
    this.clips.push(...clips);
    this.found.clear();
  }

  // An action's release animation or a timeline's, when the extractor found one for this skeleton.
  play(clip: string): void {
    if (!this.clip(clip)) return;
    this.oneShot = clip;
    this.castStage = null;
    this.current = null;
  }

  // A cast's start and loop clips: a file of its own ("=<action>"), a show or hide pair ("show_a"), or the
  // resident loop of that letter. A skeleton without it stays in its idle, as the recording shows the
  // Usurper and the Oracle through Akh Morn.
  private looped = false;
  private castClips(cast: string): [string | null, string | null] {
    const has = (name: string): string | null => (this.clip(name) ? name : null);
    if (cast[0] === '=') return [has(`cast_${cast.slice(1)}`), has(`castlp_${cast.slice(1)}`)];
    if (cast === 'magic') return [has('_mgc_thm_1'), has('_mgc_thm_2lp')];
    if (cast.startsWith('mgc_')) return [has(`_${cast}_1`), has(`_${cast}_2lp`)];
    const paired = /^(show|hide)_(.+)$/.exec(cast);
    return paired ? [has(`_${paired[1]}_sp_${paired[2]}_start`), has(`_${paired[1]}_sp_${paired[2]}_loop`)] : [has(`_sp_${cast}_1`), has(`_sp_${cast}_2lp`)];
  }

  // UNVERIFIED: the first knockback clip read as the flight, the second as getting up from it.
  private pushed = false;
  push(on: boolean): void {
    if (on === this.pushed || !this.clip('_pc_knockback_1')) return;
    this.pushed = on;
    this.oneShot = on ? '_pc_knockback_1' : '_pc_knockback_2';
    this.current = null;
  }

  update(dead: boolean, moving: boolean, dt: number, cast: string | null, state = 0, seen = true): void {
    const [start, loop] = cast ? this.castClips(cast) : [null, null];
    this.looped = !!loop;
    if (!cast) this.castStage = null;
    else if (!this.castStage && !this.oneShot) this.castStage = start ? 'start' : 'loop';
    let want: string, once = false;
    if (dead) { want = '_ded'; once = true; }
    else if (this.oneShot) { want = this.oneShot; once = true; }
    else if (start && this.castStage === 'start') { want = start; once = true; }
    else if (loop) want = loop;
    else want = moving ? '_02f_lp0' : STATE_IDLES[state] && this.clip(STATE_IDLES[state]) ? STATE_IDLES[state] : '_id0';
    if (want !== this.current) {
      this.current = want;
      const clip = this.clip(want) ?? this.clip('_id0');
      if (clip) {
        const action = this.mixer.clipAction(clip);
        if (action !== this.action) {
          // Held on its last frame, a finished one-shot gives the next clip a pose to blend from.
          if (once && clip.name.endsWith(want)) { action.setLoop(THREE.LoopOnce, 1); action.clampWhenFinished = true; }
          else action.setLoop(THREE.LoopRepeat, Infinity);
          action.reset().play();
          // UNVERIFIED: the game blends one animation into the next over about a fifth of a second;
          // cut over at once, bots snapped between running and standing.
          // Unseen it cuts: a charge starts metres from its actor's spot, and blended, its body slid there.
          if (this.action) { if (seen) this.action.crossFadeTo(action, BLEND, false); else this.action.stop(); }
          this.action = action;
        }
      }
    }
    this.mixer.update(dt);
  }
}

// Metres a second: a sprint is under 8.
const THROWN = [10, 90];

// The light an arena has besides its spotlights, where its weather's is not known. Futures Rewritten's P4 is read
// off one recording.
interface Fill { sky: number; ground: number; strength: number }
const FILL: Fill = { sky: 0xbfd4ff, ground: 0x202030, strength: 0.16 };
// For an arena whose layout has no spotlight on the floor.
const UNLIT_FILL: Fill = { sky: 0xffffff, ground: 0x606070, strength: 1.2 };
const FILLS: Record<string, Fill> = {
  '1238 P4': { sky: 0x1878d8, ground: 0x1878d8, strength: 1.6 },
};

const PLAIN_SUN = 0.18, NIGHT = 0x0d1020;
// UNVERIFIED: how strong a weather's sun and ambient light are here, how much of the sky's upper colour, in linear
// light, each step of its mist takes, and how far away that begins and is full. Matched to pictures of Futures Rewritten and Dancing Mad.
const SUN = 1.9, AMBIENT = 0.8, MIST_SKY = 0.35, MIST = [40, 500];
// A colour written past the shaders' encoding, given as the display value it should show as.
const shownAs = (hex: number): THREE.Color => new THREE.Color().setHex(hex, THREE.LinearSRGBColorSpace);

// The weathers lit with the game's own values: Dragonsong's, Omega Protocol's, Futures Rewritten's P1 and P2 and Dancing Mad's P2. UNVERIFIED, a list of our
// own: nothing in the weathers' values sets these apart. Under the
// others the same values make most floors too bright, so they keep the light matched to pictures.
const GAME_LIT: Record<string, number[]> = { 968: [2, 3, 44, 45, 46, 47, 66, 170], 1122: [77, 78, 79, 89, 174, 175, 176], 1238: [2, 35], 1363: [79, 89] };
// The game multiplies a surface's colour by the light on it, where three.js also divides by pi. Its lights are their
// colour, linear, times their strength.
const GAME_LIGHT = Math.PI;
const squared = (c: number[], out: THREE.Color): THREE.Color => out.setRGB((c[0] / 255) ** 2, (c[1] / 255) ** 2, (c[2] / 255) ** 2, THREE.LinearSRGBColorSpace);

type MapPlay = PacketClient['mapPlays'][number];
interface Judged { key: string; pieces: { o: THREE.Object3D; switched: boolean; shown: boolean }[] }
interface ArenaState { phase: string | undefined; weather: number; layers: Map<number, boolean>; mapEffects: Map<number, number> | 'any'; }

interface KeyedView { key: string; group: THREE.Group; }

// What tools/Extract/Env.cs reads: the weathers a territory knows, those that show each object some weather hides,
// and how each lights the arena.
interface ArenaWeather { weathers: number[]; shown: Record<string, number[]>; looks: Record<string, WeatherLook> }

// Dragonsong's square border is laid out twice, and the game shows only the copy whose crystals stand still. The
// layout does not tell them apart.
const NEVER_PLAYED = /\/b2416dmg2[cd]_h1\.avfx$/;

// Draws a Snapshot. Everything here is a view: no sim state lives in the scene.
export class SceneView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  // The arena draws first in a scene of its own, lit by its layout's lights, because three.js
  // lights reach every object and FFXIV lights characters apart from the background.
  private readonly arenaScene = new THREE.Scene();
  private readonly glows = new Glows();
  // UNVERIFIED: a faint fill so the arena outside its spotlights is not black.
  private readonly arenaSun = new THREE.DirectionalLight(0xffffff, PLAIN_SUN);
  private readonly haze = new THREE.Fog(0, 60, 160);
  private readonly sky = new Sky();
  private readonly arenaFill = new THREE.HemisphereLight(0xbfd4ff, 0x202030, 0.16);
  private readonly cameraLight = new THREE.DirectionalLight(0xffffff, 1.5);
  // The lights on the characters, with the colours they have where no weather tints them.
  private readonly figureLights: { light: THREE.Light; own: THREE.Color[] }[] = [];
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 2000);
  private readonly actors = new Map<number, ActorView>();
  private readonly castOmens = new Map<number, KeyedView>();
  private readonly vfxOmens = new Map<string, KeyedView>();
  private readonly tethers = new THREE.Group();
  private readonly waymarks = new THREE.Group();
  private readonly lastActors = new Map<number, Actor>();
  private readonly effects = new SceneEffects((id) => this.bodyHeight(id), (id) => {
    const b = this.lastActors.get(id)?.bnpcBase;
    return b ? this.models.skeleton(b) : null;
  }, (id, action) => {
    const b = this.lastActors.get(id)?.bnpcBase;
    return b ? this.models.castFx(b, action) : [];
  }, (id) => {
    const a = this.lastActors.get(id);
    return a ? this.scaleOf(a) : 1;
  }, (id, point, out) => this.bindPoint(id, point, out), (id, state) => {
    const a = this.lastActors.get(id), b = a?.bnpcBase;
    // A circle that is broken goes at once, though its enemy stays listed for some seconds.
    return b && !(a.hp <= 0 && a.maxHp > 0) ? this.models.vfx(b, state) : null;
  });
  private marks: Waymark[] = [];
  private arena: THREE.Object3D | null = null;
  private scenery: THREE.Object3D[] = [];
  private readonly clock = new THREE.Clock();
  private simClock = 0;
  private readonly screen = new ScreenPipeline();
  private readonly quake = new THREE.Vector3();
  private arenaKey = '';
  private waymarkKey = '';

  constructor(private readonly canvas: HTMLCanvasElement, private readonly overlay: HTMLElement, private readonly models: ModelLibrary) {
    this.renderer = new THREE.WebGLRenderer({ canvas });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    const night = shownAs(NIGHT);
    this.arenaScene.background = night;
    this.scene.fog = this.arenaScene.fog = this.haze;
    this.arenaSun.position.set(30, 60, 20);
    this.sky.mesh.visible = false;
    this.arenaScene.add(this.glows.mesh, this.arenaFill, this.arenaSun, this.sky.mesh);
    // Nothing in the arena moves: its thousands of nodes are placed once, when it loads.
    this.arenaScene.matrixWorldAutoUpdate = false;
    this.arenaScene.updateMatrixWorld(true);
    // Characters: retail lights them softly from every side, so a face turned from the sun
    // does not go dark. UNVERIFIED strengths, matched by eye to retail screenshots.
    const hemi = new THREE.HemisphereLight(0xfff6ee, 0x403838, 3);
    const sun = new THREE.DirectionalLight(0xffffff, 1.2);
    sun.position.set(30, 60, 20);
    for (const light of [hemi, sun, this.cameraLight]) this.figureLights.push({ light, own: [light.color.clone(), ...(light instanceof THREE.HemisphereLight ? [light.groundColor.clone()] : [])] });
    this.scene.add(hemi, sun, this.cameraLight, this.cameraLight.target, this.tethers, this.waymarks, this.effects.vfx.group);
    this.effects.models.shade = shadeAsGame;
    this.arenaScene.add(this.effects.models.group);
    this.warmer = new Warmer(this.renderer, this.scene, this.camera, this.effects.vfx, models, async (eobj) => this.warmer.object(await this.effects.models.file(eobj) ?? undefined, this.arenaScene));
    this.resize();
    window.addEventListener('resize', () => this.resize());
    canvas.addEventListener('webglcontextrestored', () => { this.parts?.forget(); this.applyLayerFilter(); });
  }

  private readonly warmer: Warmer;
  // Settles once everything asked for so far is prepared.
  warmed: Promise<unknown> = Promise.resolve();
  // How much of what was still missing at the call is ready by now.
  preparing(): () => number | null {
    const { warmer } = this, from = warmer.ready;
    return () => (warmer.asked > from ? (warmer.ready - from) / (warmer.asked - from) : null);
  }
  lasts(scenario: string): Promise<number | null> { return this.warmer.lasts(scenario); }
  warm(scenario: string): void { this.also(this.warmer.scenario(scenario)); }
  async openArena(scenario: string): Promise<void> {
    const place = await this.warmer.place(scenario);
    if (place) this.setArena(place.territory, new THREE.Vector3(...place.origin), 20);
  }
  warmEffects(paths: Iterable<string>): void { this.also(this.warmer.paths(paths)); }
  private also(work: Promise<unknown>): void { this.warmed = Promise.all([this.warmed, this.warmer.step(work)]); }
  // Settles when nothing is left to prepare, counting what the preparing itself asked for.
  async prepared(): Promise<void> {
    for (let seen: unknown = null; seen !== this.warmed;) await (seen = this.warmed);
    // The passes only some effects ask for.
    this.renderSoftDepth(true);
    this.screen.warm(this.renderer, this.camera);
  }

  resize(): void {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  // The arena: the territory's extracted geometry when present, else a plain disc.
  setArena(territory: number, origin: THREE.Vector3, radius: number): void {
    const key = `${territory}`;
    if (this.arenaKey === key) return;
    this.arenaKey = key;
    this.expected.clear();
    this.also(this.loadArena(territory, origin, radius));
  }

  private async loadArena(territory: number, origin: THREE.Vector3, radius: number): Promise<void> {
    if (this.arena) { this.arenaScene.remove(this.arena); this.showAllPieces(); disposeGroup(this.arena); }
    this.arenaPieces = this.judged = null;
    this.parts?.close();
    this.parts = null;
    this.depthScene.clear();
    const group = new THREE.Group();
    this.arena = group;
    this.scenery = [];
    this.movers = [];
    this.groupEffects.clear();
    this.groupPlays = {};
    this.arenaScene.add(group);
    try {
      const url = `${import.meta.env.BASE_URL}assets/territory/${territory}/arena.glb`;
      const gltf = await loadArenaFile(url);
      if (gltf) {
        const shaded = new Map<THREE.Material, THREE.Material>();
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.material || Array.isArray(mesh.material)) return;
          let m = shaded.get(mesh.material);
          if (!m) {
            shaded.set(mesh.material, m = shadeAsGame(mesh.material));
            if (m instanceof THREE.MeshStandardMaterial) takeLamps(m);
          }
          mesh.material = m;
          // Behind everything else that is see-through. UNVERIFIED: the game's own order.
          if (m.userData.shader === 'verticalfog.shpk') mesh.renderOrder = -1;
        });
        group.add(gltf.scene);
        this.arenaTerritory = territory;
        this.arenaCentre.copy(origin);
        this.weather = null;
        try {
          const r = await fetch(`${import.meta.env.BASE_URL}assets/territory/${territory}/weather.json`);
          if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) this.weather = await r.json();
        } catch { /* The arena shows as its layers' names say. */ }
        try {
          const r = await fetch(`${import.meta.env.BASE_URL}assets/territory/${territory}/effects.json`);
          if (r.ok && (r.headers.get('content-type') ?? '').includes('json'))
            for (const e of await r.json() as SceneryEffect[]) {
              // An effect inside a shared group plays when the group's own timeline starts it (a
              // phase change, a gimmick); the loose ones play all along.
              const [, , group, sub] = e.name.split('|');
              if (group !== '0') { this.groupEffects.set(`${group}|${sub}`, e); continue; }
              if (NEVER_PLAYED.test(e.path)) continue;
              // A placeholder named like the models, so the layer filter shows or hides it with them.
              const node = new THREE.Object3D();
              node.name = THREE.PropertyBinding.sanitizeNodeName(e.name);
              node.userData.effect = e;
              gltf.scene.add(node);
              this.scenery.push(node);
            }
          this.warmEffects(new Set(this.scenery.map((n) => (n.userData.effect as SceneryEffect).path)));
        } catch { /* The arena shows without its scenery effects. */ }
        this.motions = [];
        try {
          const r = await fetch(`${import.meta.env.BASE_URL}assets/territory/${territory}/motions.json`);
          if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) this.motions = (await r.json() as GroupMotion[]).map(motionOf);
        } catch { /* The arena stands still. */ }
        try {
          const r = await fetch(`${import.meta.env.BASE_URL}assets/territory/${territory}/lights.json`);
          if (r.ok && (r.headers.get('content-type') ?? '').includes('json'))
            for (const l of await r.json() as LayoutLight[]) {
              const light = layoutLight(l, origin);
              if (light) gltf.scene.add(light);
              // Lamps inside shared groups follow timelines the page doesn't run.
              else if (l.type === 'Point' && l.name.startsWith('bg:') && l.name.split('|')[2] === '0') {
                const lamp = new THREE.Object3D();
                lamp.name = THREE.PropertyBinding.sanitizeNodeName(l.name);
                lamp.userData.lamp = l;
                gltf.scene.add(lamp);
              }
            }
        } catch { /* The arena shows by its fill light alone. */ }
        try {
          const r = await fetch(`${import.meta.env.BASE_URL}assets/territory/${territory}/mapeffects.json`);
          if (r.ok && (r.headers.get('content-type') ?? '').includes('json'))
            this.mapEffectGroups = new Map(Object.entries((await r.json()).slots as Record<string, number>).map(([k, v]) => [Number(k), v]));
        } catch { this.mapEffectGroups.clear(); }
        try {
          const r = await fetch(`${import.meta.env.BASE_URL}assets/territory/${territory}/mapplays.json`);
          this.groupPlays = r.ok && (r.headers.get('content-type') ?? '').includes('json') ? await r.json() : {};
        } catch { this.groupPlays = {}; }
        this.warmEffects(new Set(this.expectedPlays.flatMap((p) => this.playsOf(p))));
        try {
          const r = await fetch(`${import.meta.env.BASE_URL}assets/territory/${territory}/mapstates.json`);
          if (!r.ok) throw new Error();
          const table = await r.json() as Record<string, Record<string, number[]>>;
          this.mapStates = new Map(Object.entries(table).map(([g, states]) =>
            [Number(g), new Map(Object.entries(states).map(([st, subs]) => [Number(st), new Set(subs)]))]));
        } catch { this.mapStates.clear(); }
        group.updateMatrixWorld(true);
        this.judged = null;
        this.arenaPieces = { root: gltf.scene, all: [...gltf.scene.children] };
        this.parts = gltf.parts;
        // One mesh per material: the twelve thousand would each ask for their shader.
        const looks = new THREE.Group();
        looks.children = [...new Map(this.arenaPieces.all.flatMap((o) => {
          const found: [THREE.Material, THREE.Mesh][] = [];
          o.traverse((c) => { const mesh = c as THREE.Mesh; if (mesh.isMesh) found.push([mesh.material as THREE.Material, mesh]); });
          return found;
        })).values()];
        this.also(this.warmArena(looks));
        for (const state of this.expected.values()) this.prepareParts(state);
        this.preparePhase();
        const opening = [...this.expected.values()][0];
        if (this.arenaState || !opening) this.applyLayerFilter();
        else this.setArenaState(opening.phase, opening.weather, [...opening.layers], opening.mapEffects, 0);
        return;
      }
    } catch { /* fall back */ }
    group.add(proceduralArena(origin, radius));
    group.updateMatrixWorld(true);
    this.collectDepth();
  }

  // three.js builds a lit material anew for each number of lights, and the arena's spotlights come and
  // go with its layers: every number it could need, up to a handful.
  private async warmArena(looks: THREE.Object3D): Promise<void> {
    await this.warmer.object(looks, this.arenaScene);
    let spots = 0;
    this.arenaPieces?.root.traverse((o) => { if ((o as THREE.SpotLight).isSpotLight) spots++; });
    for (let n = 0; n <= Math.min(MOST_LIGHTS, spots); n++) {
      const stage = new THREE.Scene();
      stage.background = this.arenaScene.background;
      stage.fog = this.arenaScene.fog;
      stage.add(new THREE.HemisphereLight(), new THREE.DirectionalLight());
      for (let i = 0; i < n; i++) { const spot = new THREE.SpotLight(); stage.add(spot, spot.target); }
      await this.warmer.step(this.warmer.object(looks, stage));
    }
  }

  // Node names are "<lgb>:<layerId>:<layerName>|<model>"; phases show different layer sets.
  arenaLayers(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const piece of this.arenaPieces?.all ?? [])
      piece.traverse((o) => { if (o.name.includes('|')) { const k = o.name.split('|')[0]; counts.set(k, (counts.get(k) ?? 0) + 1); } });
    return counts;
  }

  // Map-effect slot → the shared group (layout instance id) it switches; from tools/Extract.
  private mapEffectGroups = new Map<number, number>();
  private arenaState = '';
  get arenaLook(): string { return this.arenaState; }
  private shownState: ArenaState = { phase: undefined, weather: 0, layers: new Map(), mapEffects: new Map() };
  private weather: ArenaWeather | null = null;
  // Shared group → slot state → the pieces shown in it (tools/Extract/MapStates.cs).
  private mapStates = new Map<number, Map<number, Set<number>>>();
  private arenaTerritory = 0;
  private readonly arenaCentre = new THREE.Vector3();
  // The effects inside shared groups, by group and place, and which of them each group's timelines start:
  // group → bit → the frame its fades end, and what it tells its effects.
  private readonly groupEffects = new Map<string, SceneryEffect>();
  private groupPlays: Record<string, GroupPlays> = {};
  private readonly expectedPlays: MapPlay[] = [];

  // Map-effect slot → its last change, for when the arena's lists arrive later.
  private readonly lastPlays = new Map<number, MapPlay>();
  private playedWith: object | null = null;

  private playGroup(p: MapPlay): void {
    const group = this.mapEffectGroups.get(p.slot), plays = this.groupPlays[String(group)];
    if (plays) this.effects.arenaGroup(`arena:${group}`, plays, p.settled ? played(plays, p.state, 0) : played(plays, p.timeline, p.state), (sub) => this.groupEffects.get(`${group}|${sub}`), !!p.settled);
  }

  private playsOf(p: MapPlay): string[] {
    const group = this.mapEffectGroups.get(p.slot), plays = this.groupPlays[String(group)] ?? {};
    return played(plays, p.timeline, p.state).flatMap((bit) => plays[bit].Do.flatMap(([sub]) => this.groupEffects.get(`${group}|${sub}`)?.path ?? []));
  }

  private readonly forms = new Map<number, number | undefined>();
  // The ModelState a BNpcState row sets.
  modelState(row: number): number { return this.effects.vfx.modelState(row); }
  warpsOut(row: number): boolean { return this.effects.vfx.warpsOut(row); }

  // Tenths of a second the client adds to an action's cast bar.
  castExtra(action: number): number | undefined { return (this.effects.vfx.action(action) as { extra?: number } | null)?.extra; }

  // How long a map effect's timeline takes to fade from one look to the next.
  fadeSeconds(slot: number, timeline: number): number {
    return Math.max(0, ...Object.entries(this.groupPlays[String(this.mapEffectGroups.get(slot))] ?? {}).filter(([bit]) => timeline & Number(bit)).map(([, p]) => p.Faded)) / 30;
  }

  // Timelines a fight is known to play: their effects are read ahead.
  expectPlays(plays: MapPlay[]): void {
    this.expectedPlays.push(...plays);
    this.warmEffects(new Set(plays.flatMap((p) => this.playsOf(p))));
  }

  // What retail decides per frame: layers a phase holds on or off, and shared groups the
  // content director's map effects switch piece by piece.
  setArenaState(phase: string | undefined, weather: number, layers: [number, boolean][], mapEffects: ArenaState['mapEffects'], version: number): void {
    const key = `${phase}|${weather}|${JSON.stringify(layers)}|${version}`;
    if (key === this.arenaState) return;
    this.arenaState = key;
    this.shownState = { phase, weather, layers: new Map(layers), mapEffects };
    this.applyLayerFilter();
  }

  // The states a fight is known to put its arena in: their shapes and pictures are read ahead. A state nobody
  // announced reads its own when it comes, and its new pieces show once they have them.
  private readonly expected = new Map<string, ArenaState>();
  private parts: ArenaParts | null = null;

  expectArena(phase: string | undefined, weather: number, layers: [number, boolean][], mapEffects: Map<number, number>): void {
    const key = JSON.stringify([phase, weather, layers, [...mapEffects]]);
    if (this.expected.has(key)) return;
    const state = { phase, weather, layers: new Map(layers), mapEffects: new Map(mapEffects) };
    this.expected.set(key, state);
    this.prepareParts(state);
  }

  // For a fight that was not rehearsed: everything its phase could show, whatever the map effects. Its arena
  // may be still to come, and until then another duty's stands there, whose phases have the same names.
  private expectedPhase: { phase: string | undefined; territory?: number } | null = null;
  expectPhase(scenario: string, phase: string | undefined): void {
    const expected: NonNullable<typeof this.expectedPhase> = this.expectedPhase = { phase };
    this.also(this.warmer.place(scenario).then((place) => {
      expected.territory = place?.territory;
      if (this.expectedPhase === expected) this.preparePhase();
    }));
  }

  private preparePhase(): void {
    if (!this.expectedPhase || this.expectedPhase.territory !== this.arenaTerritory) return;
    const { phase } = this.expectedPhase;
    for (const weather of phaseWeathers(this.arenaTerritory, phase)) this.prepareParts({ phase, weather, layers: new Map(), mapEffects: 'any' });
  }

  private prepareParts(state: ArenaState): void {
    if (!this.parts || !this.arenaPieces) return;
    const slots = this.slotsOfGroups(), needed = new Set<THREE.Texture | THREE.BufferGeometry>();
    const visit = (o: THREE.Object3D): void => {
      if (this.showsPiece(o, state, slots) === false) return;
      if ((o as THREE.Mesh).isMesh) for (const t of this.parts!.missing(o as THREE.Mesh)) needed.add(t);
      o.children.forEach(visit);
    };
    this.arenaPieces.all.forEach(visit);
    if (needed.size) this.also(this.parts.load(needed, this.renderer));
  }

  // Keeps back the pieces whose shapes or pictures are not here yet, and shows them when they are.
  private awaitParts(): void {
    const parts = this.parts, needed = new Set<THREE.Texture | THREE.BufferGeometry>();
    if (!parts) return;
    for (const piece of this.arenaPieces?.all ?? []) {
      let ready = true;
      piece.traverseVisible((o) => {
        if ((o as THREE.Mesh).isMesh) for (const t of parts.missing(o as THREE.Mesh)) { needed.add(t); ready = false; }
      });
      piece.visible &&= ready;
    }
    if (needed.size) this.also(parts.load(needed, this.renderer, true).then(() => { if (this.parts === parts) this.applyLayerFilter(); }));
  }

  // The arena file holds every phase's pieces, about a hundred shown of twelve thousand. Hidden
  // ones are taken out of the scene, so drawing it doesn't walk them.
  private arenaPieces: { root: THREE.Object3D; all: THREE.Object3D[] } | null = null;

  private showAllPieces(): void {
    if (this.arenaPieces) this.arenaPieces.root.children = [...this.arenaPieces.all];
  }

  private hidePieces(): void {
    if (!this.arenaPieces) return;
    const shows = (o: THREE.Object3D): boolean => o.visible
      && ((o as THREE.Mesh).isMesh || (o as THREE.Light).isLight || o.children.some(shows));
    this.arenaPieces.root.children = this.arenaPieces.all.filter(shows);
  }

  // The pieces no map effect switches never move or change within a phase: those of one material
  // are drawn as a single mesh. Each is kept for as long as the same pieces make it up.
  private joined = new Map<string, THREE.Mesh>();

  private joinPieces(): void {
    if (!this.arenaPieces) return;
    const root = this.arenaPieces.root;
    const switched = new Set(this.mapEffectGroups.values());
    const loose: THREE.Object3D[] = [], alike = new Map<string, THREE.Mesh[]>();
    for (const piece of root.children) {
      const meshes: THREE.Mesh[] = [];
      let fixed = !switched.has(Number(piece.name.split('|')[2]));
      piece.traverseVisible((o) => {
        const mesh = o as THREE.Mesh, m = mesh.material as THREE.Material | undefined;
        if (mesh.isMesh && (!m!.transparent || m!.blending === THREE.AdditiveBlending)) meshes.push(mesh);
        else if (mesh.isMesh || (o as THREE.Light).isLight) fixed = false;
      });
      if (!fixed) { loose.push(piece); continue; }
      for (const mesh of meshes) {
        const key = `${piece.name.split('|')[4] ?? ''} ${(mesh.material as THREE.Material).uuid} ${Object.keys(mesh.geometry.attributes).sort().join()}`;
        alike.set(key, [...alike.get(key) ?? [], mesh]);
      }
    }
    const before = this.joined;
    this.joined = new Map([...alike].map(([look, meshes]) => {
      const key = `${look} ${meshes.map((m) => m.id).join()}`, known = before.get(key);
      before.delete(key);
      return [key, known ?? joinedMesh(look, meshes)];
    }));
    for (const m of before.values()) if (m.userData.merged) m.geometry.dispose();
    root.children = [...loose, ...this.joined.values()];
  }

  // What the arena's depth pass draws: its solid pieces, without their shading.
  private readonly depthScene = new THREE.Scene();
  private readonly depthMaterials = new Map<THREE.Side, THREE.Material>();

  private collectDepth(): void {
    this.depthScene.clear();
    this.collectMovers();
    const moving = new Set(this.movers.flatMap((m) => m.meshes));
    this.arena?.traverseVisible((o) => {
      const mesh = o as THREE.Mesh, m = mesh.material as THREE.Material;
      if (!mesh.isMesh || !m.depthWrite) return;
      let depth = this.depthMaterials.get(m.side);
      if (!depth) this.depthMaterials.set(m.side, depth = new THREE.MeshBasicMaterial({ side: m.side, colorWrite: false, fog: false }));
      const piece = new THREE.Mesh(mesh.geometry, depth);
      piece.matrixAutoUpdate = false;
      // A moving piece shares its place with its shape here.
      if (moving.has(mesh)) piece.matrix = piece.matrixWorld = mesh.matrixWorld;
      else { piece.matrix.copy(mesh.matrixWorld); piece.matrixWorld.copy(mesh.matrixWorld); }
      this.depthScene.add(piece);
    });
  }

  // The shown pieces their shared groups move without end, each with the place it was laid out in.
  private motions: Motion[] = [];
  private movers: { object: THREE.Object3D; meshes: THREE.Object3D[]; base: THREE.Matrix4; moves: number[] }[] = [];

  private collectMovers(): void {
    this.movers = [];
    if (!this.motions.length) return;
    for (const object of this.arenaPieces?.root.children ?? []) {
      const moves = object.userData.moves as number[] ?? movesOf(object.name.split('|')[4] ?? '');
      if (!moves.length || !moves.every((m) => this.motions[m])) continue;
      const meshes: THREE.Object3D[] = [];
      object.traverse((o) => { meshes.push(o); });
      this.movers.push({ object, meshes, base: object.userData.base ??= object.matrix.clone(), moves });
      object.matrixAutoUpdate = false;
    }
    this.moveArena(true);
  }

  private runTime = 0;
  private pulsingSince: number | null = null; // In scenario time.
  private movedAt = -1;
  private moveArena(all = false): void {
    if (!this.movers.length || (!all && this.runTime === this.movedAt)) return;
    this.movedAt = this.runTime;
    for (const m of this.motions) m.stale = true;
    for (const { object, base, moves } of this.movers) {
      object.matrix.copy(base);
      for (const m of moves) object.matrix.premultiply(moved(this.motions[m], this.runTime));
      object.updateMatrixWorld(true);
    }
  }

  // The spot on the arena's floor under a point of the window.
  groundAt(x: number, y: number): { x: number; z: number } {
    const box = this.renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((x - box.left) / box.width) * 2 - 1, 1 - ((y - box.top) / box.height) * 2), this.camera);
    const { origin, direction } = ray.ray, at = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.arenaCentre.y), new THREE.Vector3());
    // Above the horizon: as far as it goes that way.
    return at ?? { x: origin.x + direction.x * 1e4, z: origin.z + direction.z * 1e4 };
  }

  aimAt(spot: { x: number; z: number } | null, radius = 0): void { this.effects.aim = spot && { ...spot, y: this.arenaCentre.y, radius }; }

  private applyLayerFilter(): void {
    this.showAllPieces();
    this.filterLayers();
    this.awaitParts();
    this.hidePieces();
    this.joinPieces();
    this.collectDepth();
  }

  // Which pieces the phase and its layers show. A map effect changes only those of the groups it
  // switches; asking all twelve thousand each time took 5–8 ms.
  private judged: Judged | null = null;

  private slotsOfGroups(): Map<number, number> { return new Map([...this.mapEffectGroups].map(([slot, group]) => [group, slot])); }

  private filterLayers(): void {
    const slots = this.slotsOfGroups(), state = this.shownState, key = JSON.stringify([state.phase, state.weather, [...state.layers]]);
    if (this.judged?.key !== key) {
      const pieces: Judged['pieces'] = [];
      this.arena?.traverse((o) => { pieces.push({ o, switched: slots.has(Number(o.name.split('|')[2])), shown: this.showsPiece(o, state, slots) ?? true }); });
      this.judged = { key, pieces };
      for (const { o, shown } of pieces) o.visible = shown;
    } else for (const { o, switched, shown } of this.judged.pieces) o.visible = switched ? this.showsPiece(o, state, slots) ?? true : shown;
    this.lightArena();
  }

  private lightArena(): void {
    const { phase, weather } = this.shownState, look = this.weather?.looks[weather], own = FILLS[`${this.arenaTerritory} ${phase}`];
    const around = GAME_LIT[this.arenaTerritory]?.includes(weather) ? look?.around : undefined;
    const place = `${this.arenaTerritory} ${weather}`, indoors = INDOORS[place], far = FAR_HAZE[place], dim = DIMMED[place], lent = LAMPS[place], lamps: Lamp[] = [];
    this.arena?.traverse((o) => {
      if (o.userData.light) { lightLamp(o as THREE.SpotLight, !!around); if (indoors) (o as THREE.SpotLight).intensity *= indoors.lamps; if (lent) (o as THREE.SpotLight).color.multiply(new THREE.Color().fromArray(lent)); }
      if (o.userData.lamp && o.visible && around) lamps.push(o.userData.lamp as Lamp);
    });
    lightByLamps(lamps, this.arenaCentre);
    effectLight.sun = look ? squared(look.sun, new THREE.Color()).multiplyScalar(look.sun[3]).toArray() : [1, 1, 1];
    effectLight.around = look?.around?.slice(0, 3) ?? [0, 0, 0];
    const cast = new THREE.Color().fromArray(FIGURES[place] ?? [1, 1, 1]);
    for (const { light, own: [color, ground] } of this.figureLights) {
      light.color.copy(color).multiply(cast);
      if (light instanceof THREE.HemisphereLight) light.groundColor.copy(ground).multiply(cast).multiply(new THREE.Color().fromArray(SHADES[place] ?? [1, 1, 1]));
    }
    const lit = !!look || this.dimLights() >= FLOOR_LIGHT / 4, fill = own ?? (lit ? FILL : UNLIT_FILL);
    this.arenaFill.color.setHex(fill.sky); this.arenaFill.groundColor.setHex(fill.ground); this.arenaFill.intensity = fill.strength;
    this.arenaSun.color.setHex(0xffffff); this.arenaSun.intensity = PLAIN_SUN;
    this.sky.mesh.visible = !!look;
    this.screen.filter.fromArray(look?.filter ?? [0, 0, 0, 1]);
    this.screen.preset.value = PRESET.has(String(this.arenaTerritory));
    if (!look) { this.haze.color.copy(shownAs(NIGHT)); this.haze.near = 60; this.haze.far = 160; return; }
    if (around) {
      this.arenaFill.color.fromArray(around.map((v, i) => v * (indoors?.around[i] ?? 1))); this.arenaFill.groundColor.copy(this.arenaFill.color); this.arenaFill.intensity = GAME_LIGHT;
      squared(look.sun, this.arenaSun.color); this.arenaSun.intensity = indoors ? 0 : GAME_LIGHT * look.sun[3];
      if (dim) for (const light of [this.arenaFill.color, this.arenaFill.groundColor, this.arenaSun.color]) light.multiply(new THREE.Color().fromArray(dim));
    } else if (!own) {
      const [above, , below] = look.ambient;
      this.arenaFill.color.setRGB(above[0] / 255, above[1] / 255, above[2] / 255, THREE.SRGBColorSpace);
      this.arenaFill.groundColor.setRGB(below[0] / 255, below[1] / 255, below[2] / 255, THREE.SRGBColorSpace);
      this.arenaFill.intensity = AMBIENT * above[3];
      this.arenaSun.color.setRGB(look.sun[0] / 255, look.sun[1] / 255, look.sun[2] / 255, THREE.SRGBColorSpace);
      this.arenaSun.intensity = SUN * look.sun[3];
    }
    const mist = look.mist * MIST_SKY, high = new THREE.Color().setRGB(...look.skyHigh.slice(0, 3).map((c) => c / 255) as [number, number, number], THREE.SRGBColorSpace).toArray();
    this.haze.color.setRGB(...[0, 1, 2].map((i) => Math.min(1, look.fog[i] / 255 + mist * high[i])) as [number, number, number], THREE.LinearSRGBColorSpace);
    if (far !== undefined) this.haze.color.copy(shownAs(far));
    const tint = new THREE.Color().fromArray(VOIDS[place] ?? [1, 1, 1]);
    this.haze.color.multiply(tint);
    this.haze.near = look.fogNear;
    this.haze.far = FAR_REACH[place] ?? look.fogNear + (look.fogFar - look.fogNear) / Math.max(0.001, look.fogMost);
    if (mist) { this.haze.near = MIST[0]; this.haze.far = MIST[1]; }
    // UNVERIFIED: where recordings show one colour all around, the fog below is it from close by.
    lightBackdrop(look, far === undefined ? this.haze : new THREE.Fog(this.haze.color, 0, this.haze.far / 10), !mist, PRESET.has(String(this.arenaTerritory)));
    const shown = (c: number[]) => c.slice(0, 3).map((v) => v / 255 * c[3]), picture = (kind: string, n: number) => (n ? `${import.meta.env.BASE_URL}assets/territory/${this.arenaTerritory}/${kind}-${n}.png` : null);
    this.sky.show(look.sky ? `${import.meta.env.BASE_URL}assets/territory/${this.arenaTerritory}/sky-${look.sky}.png` : null, this.haze.color, new THREE.Color().setRGB(mist * high[0], mist * high[1], mist * high[2], THREE.LinearSRGBColorSpace), look.fogOnSky * Math.min(1, look.fogMost), mist || far !== undefined ? 1 : 0, tint, SKIES[place] === undefined ? null : shownAs(SKIES[place]),
      look.clouds && { ring: picture('cloudside', look.clouds.around), roof: picture('cloud', look.clouds.above), power: look.clouds.power, lit: shown(look.clouds.lit), shaded: shown(look.clouds.shaded) });
  }

  // Where nobody knows which layers belong to a phase, the lights of every phase shine at once (111 in
  // Alexander) and burn the floor white. UNVERIFIED: the layer that lights the floor
  // most stands for all, and no part of the floor gets more than Futures Rewritten's does.
  private dimLights(): number {
    const layers = new Map<string, THREE.SpotLight[]>();
    this.arena?.traverse((o) => {
      if (!o.userData.light || !o.visible) return;
      const layer = o.name.split('|')[0];
      layers.set(layer, [...layers.get(layer) ?? [], o as THREE.SpotLight]);
    });
    const most = (lights: THREE.SpotLight[]) => Math.max(...FLOOR_POINTS.map((_, i) => lights.reduce((sum, l) => sum + (l.userData.floor as number[])[i], 0)));
    const [kept, ...rest] = [...layers.values()].sort((a, b) => most(b) - most(a));
    for (const l of rest.flat()) l.visible = false;
    if (!kept) return 0;
    kept.sort((a, b) => most([b]) - most([a])).forEach((l, i) => { l.visible = i < MOST_LIGHTS && most([l]) > 0; });
    const floor = most(kept.filter((l) => l.visible)), scale = Math.min(1, FLOOR_LIGHT / floor);
    for (const l of kept) l.intensity = (l.userData.full as number) * scale;
    return floor;
  }

  // Whether an arena state shows a piece; undefined for what isn't one of the layout's.
  private showsPiece(o: THREE.Object3D, state: ArenaState, slots: Map<number, number>): boolean | undefined {
    const parts = o.name.split('|');
    if (parts.length < 3) return undefined;
    if (NEVER_SHOWN[this.arenaTerritory]?.test(o.name)) return false;
    // GLTFLoader drops the ':' of "<lgb>:<layerId>:<layerName>".
    const placed = this.weather?.shown[parts[2] === '0' ? parts[3] : parts[2]];
    if (SHOWN_TOO[`${this.arenaTerritory} ${state.weather}`]?.test(o.name)) return true;
    const follows = !!placed && this.weather!.weathers.includes(state.weather);
    if (follows && !placed.includes(state.weather)) return false;
    const layerId = Number(/^(?:bg|planmap|planevent|planlive|vfx)(\d+)/.exec(parts[0])?.[1] ?? NaN);
    const group = Number(parts[2]);
    const slot = slots.get(group);
    if (slot !== undefined) {
      const states = this.mapStates.get(group);
      const sub = Number(parts[3]);
      if (state.mapEffects === 'any') return !states || [...states.values()].some((s) => s.has(sub));
      const effect = state.mapEffects.get(slot) ?? 0;
      const shown = states?.get(effect);
      // UNVERIFIED: a table whose states all list the same pieces (Omega Protocol's Eyes) can't tell them apart. A piece
      // such a table leaves out stays hidden: the mask of Dancing Mad's P3 clouds lay under its floor in red and white.
      const alike = !!states && states.size > 1 && !!shown?.has(sub) && [...states.values()].every((x) => x.size === shown?.size && [...x].every((id) => shown.has(id)));
      // A light shines while its piece does: the sub id's top byte names the sub-group.
      if (o.userData.light) return shown ? [...shown].some((s) => s >>> 24 === sub >>> 24) : effect !== 4 && effect !== 0;
      // The state table lists the models a capture saw; an effect it never lists follows the group.
      const listed = !!shown && !alike && (!o.userData.effect || [...states!.values()].some((s) => s.has(sub)));
      return listed ? shown!.has(sub) : effect !== 4 && effect !== 0;
    }
    if (!Number.isFinite(layerId)) return true;
    const held = state.layers.get(layerId & 0xFFFF);
    if (held !== undefined) return held;
    return follows || !otherPhase(this.arenaTerritory, state.phase, parts[0]);
  }

  private boundary: THREE.Object3D | null = null;
  private boundaryKey = '';

  // Where the sim kills anyone who walks out: a stand-in for arenas whose own edge effect was not
  // extracted.
  setBoundary(boundary: Snapshot['boundary'], origin: THREE.Vector3): void {
    if (this.scenery.length) boundary = undefined;
    const key = boundary ? `${boundary.shape}:${boundary.size}:${origin.x}:${origin.z}` : '';
    if (key === this.boundaryKey) return;
    this.boundaryKey = key;
    if (this.boundary) { this.scene.remove(this.boundary); disposeGroup(this.boundary); this.boundary = null; }
    if (!boundary) return;
    const height = 1.6;
    const geometry = boundary.shape === 'circle'
      ? new THREE.CylinderGeometry(boundary.size, boundary.size, height, 128, 1, true)
      : new THREE.CylinderGeometry(boundary.size * Math.SQRT2, boundary.size * Math.SQRT2, height, 4, 1, true);
    const wall = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { color: { value: new THREE.Color(0xff6a4d) } },
      vertexShader: 'varying float h; void main() { h = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform vec3 color; varying float h; void main() { gl_FragColor = vec4(color, 0.55 * (1.0 - smoothstep(-${height / 2}, ${height / 2}, h))); }`,
    }));
    if (boundary.shape === 'square') wall.rotation.y = Math.PI / 4;
    wall.position.copy(origin).add(new THREE.Vector3(0, height / 2, 0));
    this.boundary = wall;
    this.scene.add(wall);
  }

  setWaymarks(marks: Waymark[]): void {
    const key = JSON.stringify(marks);
    if (key === this.waymarkKey) return;
    this.waymarkKey = key;
    this.waymarks.clear();
    this.marks = marks;
    for (const m of marks) this.waymarks.add(waymarkMesh(m));
  }

  update(snap: Snapshot, focus: number | null, client?: PacketClient): void {
    this.runTime = snap.t ?? 0;
    this.moveArena();
    const live = new Set<number>();
    const dt = Math.min(this.clock.getDelta(), 0.1) * (snap.paused ? 0 : snap.speed ?? 1);
    // What the sim itself played since the last look: the page's own frame is another length whenever the
    // fight changes speed or its snapshots come late, and a run then measured as a throw.
    const played = Math.max(0, snap.clock - this.simClock);
    this.simClock = snap.clock;
    scrollMasks(dt);
    runBackdrop(dt);
    this.sky.update(this.camera.position, dt);
    // Not by the packets' own clock: that stands still between packets.
    if (client?.weather.id !== PULSING_WEATHER) this.pulsingSince = null; else this.pulsingSince = Math.min(this.pulsingSince ?? Infinity, this.runTime);
    tintSkies(this.pulsingSince, this.runTime);
    this.party = (snap.actors ?? []).filter((a) => a.role || a.player);
    for (const a of snap.actors ?? []) {
      if (client?.warping.has(a.id)) a.form = this.forms.get(a.id); else this.forms.set(a.id, a.form);
      a.bnpcBase = this.models.shape(a.bnpcBase, a.form);
      live.add(a.id);
      this.lastActors.set(a.id, a);
      let view = this.actors.get(a.id);
      // The player's job and seat are set when a run starts, after the actor first shows up.
      if (view && view.key !== actorKey(a)) { this.removeActor(a.id, view); view = undefined; }
      if (!view) { view = this.createActor(a); this.actors.set(a.id, view); }
      const shown = this.effects.visibility(a.id);
      view.fade?.set(shown);
      view.root.visible = !this.effects.hides(a) && shown > (view.fade ? 0 : 0.5) && (a.targetable || !this.models.nameless(a.bnpcBase));
      const parts = [...new Set([...shownParts(client?.partFlags.get(a.id) ?? 0), ...this.effects.parts(a.id)])];
      if (view.model && view.parts !== parts.join()) { view.parts = parts.join(); showParts(view.model, parts); }
      if (view.ring) view.ring.visible = a.targetable && a.hp > 0;
      if (view.model && a.bnpcBase) this.models.light(view.model, a.bnpcBase, client?.glowing.get(a.id) ?? UNLIT, client?.clock ?? 0);
      const moved = Math.hypot(a.x - view.root.position.x, a.z - view.root.position.z);
      view.speed = a.pace ?? (played > 0 ? view.speed * 0.7 + (moved / played) * 0.3 : view.speed);
      // Faster than anyone runs but no teleport, for more than a moment: something pushes them.
      const pace = a.pace ?? (played > 0 ? moved / played : 0), thrown = pace > THROWN[0] && pace < THROWN[1];
      // UNVERIFIED: on ice a character slides as it stands.
      const slid = client?.slides.get(a.id), sliding = slid !== undefined && client!.clock - slid < 2;
      if (played > 0) view.thrown = thrown && !sliding ? view.thrown + played : 0;
      if (played > 0 && !a.bnpcBase) view.anim?.push(view.thrown > 0.04);
      view.root.position.set(a.x, a.y, a.z);
      view.root.rotation.y = a.rot;
      if (a.scale && view.model) view.model.scale.setScalar(a.scale);
      (view.body.material as THREE.MeshStandardMaterial).opacity = a.hp > 0 || !a.role ? 1 : 0.35;
      if (snap.limitBreak && !a.bnpcBase) this.readyLimit(a, view, snap.limitBreak);
      for (const clip of client?.takeClips(a.id) ?? []) view.anim?.play(clip);
      view.anim?.update(a.hp <= 0 && a.maxHp > 0, view.speed > 1.5 && !sliding, dt, this.castOf(a), client?.modelStates.get(a.id), view.root.visible);
      this.float(view, a, dt);
      this.updateCastOmen(a);
    }
    for (const [id, view] of this.actors) if (!live.has(id)) this.removeActor(id, view);
    for (const [id, omen] of this.castOmens) {
      const cast = live.has(id) ? snap.actors?.find((a) => a.id === id)?.cast : undefined;
      if (cast && !cast.full && cast.current >= (cast.omenDelay ?? 0)) continue;
      this.scene.remove(omen.group); disposeGroup(omen.group); this.castOmens.delete(id);
    }
    this.updateVfx(snap);
    this.updateScenery();
    if (this.playedWith !== this.groupPlays) {
      this.playedWith = this.groupPlays;
      this.effects.groups.clear('arena:');
      for (const p of this.lastPlays.values()) this.playGroup({ ...p, settled: true });
    }
    for (const p of client?.mapPlays.splice(0) ?? []) {
      if (p.settled) this.effects.groups.end(`arena:${this.mapEffectGroups.get(p.slot)}`);
      this.lastPlays.set(p.slot, p);
      this.playGroup(p);
    }
    this.effects.update(snap, client, dt, this.camera, this.marks);
    // The game's own ground markers replace the icon stand-ins once they load.
    this.waymarks.visible = !this.marks.some((m) => this.effects.has(`waymark:${m.slot}:${m.x}:${m.z}`));
    this.updateTethers(snap, client);
    this.updateLabels(snap, focus, client);
  }

  // The body goes up, with the bubble bound to it; the ring that shows where it stands stays below.
  private float(view: ActorView, a: Actor, dt: number): void {
    const held = a.hp > 0 ? a.statuses.find((s) => s.id === FLOATING) : undefined;
    if (held) view.floating = held.param / 100;
    else if (!view.lift) return;
    view.lift = THREE.MathUtils.clamp(view.lift + (held ? dt : -dt) / FLOAT_SECONDS, 0, 1);
    const height = floatHeight(view);
    for (const part of [view.person, view.body]) if (part) part.position.y = (part.userData.restsAt ??= part.position.y) + height;
  }

  set heard(play: (path: string, from: THREE.Vector3) => void) { this.effects.heard = this.effects.vfx.heard = play; }

  private scaleOf(a: Actor): number { return a.scale ?? (a.bnpcBase ? this.models.scale(a.bnpcBase) : 1); }

  // From an actor's feet to a bind point, in the pose it stands in now.
  private bindPoint(id: number, point: number, out: THREE.Vector3): boolean {
    const view = this.actors.get(id), a = this.lastActors.get(id);
    const place = a && this.models.bindPoint(a.bnpcBase, point);
    if (!view || !place) return false;
    const standing = (v: THREE.Vector3): boolean => { v.multiplyScalar(this.scaleOf(a)).applyQuaternion(view.root.quaternion); return true; };
    if (!view.bones) {
      let mesh: THREE.SkinnedMesh | undefined;
      view.root.traverse((o) => { if (!mesh && (o as THREE.SkinnedMesh).isSkinnedMesh) mesh = o as THREE.SkinnedMesh; });
      if (!mesh) {
        // The helpers a fight casts from have no body, but the root is where they stand.
        const rest = this.models.restPoint(a.bnpcBase, point);
        if (rest) return standing(out.fromArray(rest));
        if (place.bone !== 'n_root') return false;
        return standing(out.copy(place.offset));
      }
      view.bones = { mesh, byName: new Map(mesh.skeleton.bones.map((b) => [b.name, b])) };
    }
    const { mesh, byName } = view.bones, still = place.bone.endsWith(STILL), bone = byName.get(still ? place.bone.slice(0, -STILL.length) : place.bone);
    if (!bone) return false;
    if (still) {
      const { bones, boneInverses } = mesh.skeleton;
      out.setFromMatrixPosition(bindMatrix.copy(boneInverses[bones.indexOf(bone)]).invert()).add(place.offset);
      return standing(out);
    }
    bone.updateWorldMatrix(true, false);
    out.copy(place.offset).applyMatrix4(bone.matrixWorld).sub(view.root.position);
    return true;
  }

  // Half the height of what the actor shows, remeasured each second while its model loads. One that
  // left keeps its last height, so the effects it left with stay up where its body was.
  private bodyHeight(id: number): number {
    const view = this.actors.get(id);
    if (!view) return 0;
    const now = performance.now();
    if (!view.measured || (view.root.visible && !view.lift && now - view.measured.at > 1000)) {
      const box = new THREE.Box3();
      view.root.updateWorldMatrix(true, true);
      view.root.traverseVisible((o) => { if ((o as THREE.Mesh).isMesh) box.expandByObject(o, false); });
      view.measured = { height: box.isEmpty() ? 0 : (box.max.y - box.min.y) / 2, at: now };
    }
    return view.measured.height;
  }

  // Drawn over the finished picture.
  guide: THREE.Scene | null = null;
  private halo: THREE.Object3D | null = null;

  render(): void {
    this.cameraLight.position.copy(this.camera.position).y += 2;
    this.camera.getWorldDirection(this.cameraLight.target.position).add(this.camera.position);
    const vfx = this.effects.vfx;
    this.camera.position.add(vfx.cameraQuake(this.camera, this.quake));
    vfx.follow(this.camera);
    this.glows.show(vfx.lights(this.camera), this.camera);
    this.renderSoftDepth(this.glows.mesh.visible || vfx.wantsDepth() || fogWantsDepth());
    this.screen.begin(this.renderer);
    this.renderer.autoClear = true;
    this.renderer.render(this.arenaScene, this.camera);
    this.renderer.autoClear = false;
    // On its spot in Learn Mode the player has that ring around them.
    if (this.halo) this.halo.visible = !this.guide?.userData.standing;
    this.renderer.render(this.scene, this.camera);
    this.warmer.compiled();
    this.screen.end(this.renderer, vfx.radialBlur(this.camera), this.camera);
    if (this.guide) this.renderer.render(this.guide, this.camera);
    this.camera.position.sub(this.quake);
  }

  // The arena's depth, for soft particles to fade against: drawn only while one is live.
  private renderSoftDepth(wanted: boolean): void {
    softDepth.ready.value = 0;
    if (!wanted) return;
    const size = this.renderer.getDrawingBufferSize(softDepth.size.value);
    if (!this.depthTarget) {
      this.depthTarget = new THREE.WebGLRenderTarget(size.x, size.y);
      this.depthTarget.depthTexture = new THREE.DepthTexture(size.x, size.y);
    } else if (this.depthTarget.width !== size.x || this.depthTarget.height !== size.y) this.depthTarget.setSize(size.x, size.y);
    this.renderer.setRenderTarget(this.depthTarget);
    this.renderer.autoClear = true;
    this.renderer.render(this.depthScene, this.camera);
    this.renderer.setRenderTarget(null);
    softDepth.texture.value = this.depthTarget.depthTexture;
    softDepth.near.value = this.camera.near;
    softDepth.far.value = this.camera.far;
    softDepth.ready.value = 1;
  }
  private depthTarget: THREE.WebGLRenderTarget | null = null;

  private removeActor(id: number, view: ActorView): void {
    this.scene.remove(view.root);
    disposeGroup(view.root);
    view.fade?.dispose();
    view.label.remove();
    this.actors.delete(id);
  }

  private castOf(a: Actor): string | null {
    if (!a.cast) return null;
    if (a.bnpcBase) return this.models.castLoop(a.bnpcBase, a.cast.action);
    return this.models.isLimit(a.cast.action) ? `=${a.cast.action}` : null;
  }

  // With bars to spend, a party member's limit break is fetched before they use it.
  private readyLimit(a: Actor, view: ActorView, bars: number): void {
    const id = view.anim && this.models.limit(a.job, bars);
    if (!id || view.limits.has(id)) return;
    view.limits.add(id);
    const anim = view.anim!;
    void this.models.limitClips(id).then((clips) => anim.add(clips));
    this.also(this.warmer.actions([id]));
  }

  // Whose look a copy of a player has: it appears where its owner stands.
  private ownerJob(a: Actor): number {
    let best = 0, near = Infinity;
    for (const p of this.party) { const d = Math.hypot(p.x - a.x, p.z - a.z); if (d < near) { near = d; best = this.humanJob(p); } }
    return best;
  }
  private party: Actor[] = [];

  // Only each seat's usual job has a model, and a player brings their own: they wear their seat's. Between
  // fights they have no seat, and wear that of the first one their job can take.
  private humanJob(a: Actor): number {
    if (this.models.hasHuman(a.job)) return a.job;
    const seat = JOBS_OF_ROLE[ROLES.indexOf(a.role as (typeof ROLES)[number])] ?? JOBS_OF_ROLE.find((jobs) => jobs.includes(a.job));
    return seat?.[0] ?? a.job;
  }

  private createActor(a: Actor): ActorView {
    const root = new THREE.Group();
    const isParty = !!a.role || a.player;
    const radius = isParty ? 0.35 : Math.max(0.5, Math.min(a.radius * 0.25, 1.6));
    const height = isParty ? 1.7 : Math.max(2.4, radius * 3);
    const color = isParty ? roleColor(a.role ?? '') : (a.hostile === false ? 0x6fd08c : 0xb04ad8);
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(radius, Math.max(0.1, height - radius * 2), 6, 16),
      new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.1, transparent: true }),
    );
    body.position.y = height / 2;
    const nose = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.45, radius * 0.9, 12), new THREE.MeshStandardMaterial({ color: 0xffffff }));
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, height * 0.75, radius + radius * 0.3);
    root.add(body, nose);
    let ring: THREE.Mesh | null = null;
    if (!isParty && a.radius > 0) {
      ring = new THREE.Mesh(
        new THREE.RingGeometry(a.radius - 0.08, a.radius, 64),
        new THREE.MeshBasicMaterial({ color: a.hostile === false ? 0x8fe0a0 : 0xff5050, side: THREE.DoubleSide, transparent: true, forceSinglePass: true, opacity: 0.8 }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.03;
      root.add(ring);
    }
    if (a.player) {
      const halo = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.6, 32), new THREE.MeshBasicMaterial({ color: 0xfff27a, side: THREE.DoubleSide }));
      halo.rotation.x = -Math.PI / 2; halo.position.y = 0.04;
      root.add(halo);
      this.halo = halo;
    }
    if (!isParty && a.bnpcBase && this.models.empty(a.bnpcBase)) { body.visible = false; nose.visible = false; }
    if (!isParty && a.bnpcBase && this.models.has(a.bnpcBase)) {
      body.visible = false; nose.visible = false;
      const scale = this.scaleOf(a);
      void this.models.instance(a.bnpcBase).then((model) => {
        if (!model) { body.visible = true; nose.visible = true; return; }
        model.object.scale.setScalar(scale);
        root.add(model.object); view.model = model.object;
        view.fade = new BodyFade(model.object);
        if (model.clips.length) view.anim = new ActorAnimation(model.object, model.clips);
      });
    }
    this.scene.add(root);
    const label = document.createElement('div');
    label.className = 'nameplate' + (isParty ? ' party' : ' enemy');
    this.overlay.appendChild(label);
    const view: ActorView = { key: actorKey(a), root, body, ring, label, marker: null, anim: null, model: null, parts: '', speed: 0, thrown: 0, lift: 0, floating: 0, limits: new Set() };
    const job = isParty ? this.humanJob(a) : this.models.copies(a.bnpcBase) ? this.ownerJob(a) : 0;
    if (this.models.hasHuman(job)) {
      void this.models.human(job).then((model) => {
        if (!model) return;
        body.visible = false; nose.visible = false;
        root.add(model.object);
        view.person = model.object;
        view.fade = new BodyFade(model.object);
        view.anim = new ActorAnimation(model.object, model.clips);
      });
    }
    return view;
  }

  private updateCastOmen(a: Actor): void {
    const cast = a.cast;
    if (!cast || cast.full || !a.bnpcBase || cast.castType === undefined || cast.castType === 1 || cast.current < (cast.omenDelay ?? 0)) return;
    const key = `${cast.action}:${cast.x.toFixed(2)}:${cast.z.toFixed(2)}:${cast.rot.toFixed(3)}`;
    const existing = this.castOmens.get(a.id);
    const played = !!cast.omen && this.effects.castOmen(`${a.id}:${key}`, cast.omen, cast.castType, cast.range ?? 0, cast.width ?? 0, a.radius, cast.x, cast.y, cast.z, cast.rot);
    if (existing?.key === key) { existing.group.visible = !played; return; }
    if (existing) { this.scene.remove(existing.group); disposeGroup(existing.group); }
    const shape = shapeForAction(cast.castType, cast.range ?? 0, cast.width ?? 0, cast.omen, a.radius);
    if (!shape || !cast.omen) { this.castOmens.delete(a.id); return; }
    const group = buildOmen(shape);
    group.position.set(cast.x, cast.y + 0.05, cast.z);
    group.rotation.y = cast.rot;
    group.visible = !played;
    this.scene.add(group);
    this.castOmens.set(a.id, { key, group });
  }

  private updateScenery(): void {
    for (const node of this.scenery) {
      let shown = true;
      for (let o: THREE.Object3D | null = node; o && shown; o = o.parent) shown = o.visible;
      if (!shown) continue;
      const e = node.userData.effect as SceneryEffect;
      this.effects.scenery(e.name, e.path, e.position, e.rotation, e.scale);
    }
  }

  private updateVfx(snap: Snapshot): void {
    const live = new Set<string>();
    for (const v of snap.vfx ?? []) {
      const key = `${v.path}@${v.x.toFixed(2)},${v.z.toFixed(2)},${v.rot.toFixed(3)},${v.sx.toFixed(2)}`;
      live.add(key);
      const played = this.effects.staticEffect(key, v.path, v.x, v.y, v.z, v.rot, v.sx, v.sy, v.sz);
      const drawn = this.vfxOmens.get(key);
      if (drawn) { drawn.group.visible = !played; continue; }
      const shape = shapeForVfx(v.path, v.sx, v.sz);
      if (!shape) continue;
      const group = buildOmen(shape);
      group.position.set(v.x, v.y + 0.06, v.z);
      group.rotation.y = v.rot;
      group.visible = !played;
      this.scene.add(group);
      this.vfxOmens.set(key, { key, group });
    }
    for (const [key, view] of this.vfxOmens) {
      if (live.has(key)) continue;
      this.scene.remove(view.group); disposeGroup(view.group); this.vfxOmens.delete(key);
    }
  }

  private updateTethers(snap: Snapshot, client?: PacketClient): void {
    this.tethers.children.forEach((c) => disposeGroup(c));
    this.tethers.clear();
    const byId = new Map((snap.actors ?? []).map((a) => [a.id, a]));
    const all = tethers(snap, client).filter((t) => !this.effects.has(`tether:${t.id}:${t.a}:${t.b}`));
    for (const t of all) {
      const a = byId.get(t.a), b = byId.get(t.b);
      if (!a || !b) continue;
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(a.x, a.y + 1.2, a.z), new THREE.Vector3(b.x, b.y + 1.2, b.z)]);
      this.tethers.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color: tetherColor(t.id), linewidth: 2 })));
    }
  }



  hides(a: Actor): boolean { return this.effects.hides(a); }

  private updateLabels(snap: Snapshot, focus: number | null, client?: PacketClient): void {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const v = new THREE.Vector3();
    for (const a of snap.actors ?? []) {
      const view = this.actors.get(a.id);
      if (!view) continue;
      const isParty = !!a.role || a.player;
      // As in retail, friendly NPCs (the fragment of fate) carry no nameplate, nor does what can't be targeted,
      // even while it casts (the hourglasses of Ultimate Relativity).
      const show = !this.effects.hides(a) && (isParty || (a.hostile && a.targetable && a.hp > 0));
      if (!show) { view.label.style.display = 'none'; continue; }
      v.set(a.x, a.y + floatHeight(view) + (isParty ? 2.2 : Math.max(3, a.radius * 1.5)), a.z).project(this.camera);
      if (v.z > 1) { view.label.style.display = 'none'; continue; }
      view.label.style.display = '';
      // Under a limit cut number, whose lowest dots it would cover from afar.
      const numbered = [...client?.lockons.values() ?? []].some((l) => l.actor === a.id && NUMBERS.test(l.path ?? this.effects.vfx.lockonPath(l.id!) ?? ''));
      view.label.style.transform = `translate(-50%, ${numbered ? 0 : -100}%) translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px)`;
      // Only for a marker without an effect to show.
      const lockons = [...client?.lockons ?? []].filter(([key, l]) => l.actor === a.id && l.id !== undefined && !this.effects.has(key));
      const text = (isParty ? (a.role ? shortRole(a.role) : t('You')) : npcName(a.displayName || a.name)) + lockons.map(([, l]) => ` ◎${l.id}`).join('');
      let sign = -1;
      for (const [s, target] of client?.signs ?? []) if (target === a.id) sign = s;
      const key = `${text}|${sign}`;
      if (view.label.dataset.key !== key) {
        view.label.dataset.key = key;
        view.label.textContent = text;
        const icon = sign >= 0 ? markerIconUrl(sign) : null;
        if (icon) {
          const img = document.createElement('img');
          img.className = 'sign';
          img.onerror = () => img.remove();
          img.src = icon;
          view.label.prepend(img);
        }
      }
      view.label.dataset.id = String(a.id);
      view.label.classList.toggle('targetable', !isParty && a.targetable && a.hp > 0);
      view.label.classList.toggle('focus', a.id === focus);
      view.label.classList.toggle('dead', a.hp === 0 && isParty);
    }
  }
}

function actorKey(a: Actor): string { return `${a.job}:${a.role ?? ''}:${a.player}:${a.bnpcBase ?? 0}`; }

function shortRole(role: string): string { return ROLE_SHORT[role] ?? role; }

// Channeling sheet ids the encounters use; the rest cycle a palette. UNVERIFIED colours: the
// game draws these from the Channeling row's VFX.
const TETHER_COLORS: Record<number, number> = { 133: 0xb070ff, 134: 0xffe040 };

function tetherColor(id: number): number {
  if (TETHER_COLORS[id]) return TETHER_COLORS[id];
  const palette = [0x7fd4ff, 0xff7f7f, 0xffe07f, 0xb57fff, 0x7fffaa];
  return palette[id % palette.length];
}

function proceduralArena(origin: THREE.Vector3, radius: number): THREE.Group {
  const g = new THREE.Group();
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(radius, 128),
    new THREE.MeshStandardMaterial({ color: 0x5d6b8a, roughness: 0.85, metalness: 0.05 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.copy(origin);
  g.add(floor);
  const grid = new THREE.Group();
  const lineMat = new THREE.LineBasicMaterial({ color: 0x8796b8, transparent: true, opacity: 0.35 });
  for (let r = 5; r < radius; r += 5) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 128; i++) { const t = (i / 128) * Math.PI * 2; pts.push(new THREE.Vector3(Math.sin(t) * r, 0.01, Math.cos(t) * r)); }
    grid.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat));
  }
  for (let i = 0; i < 8; i++) {
    const t = (i / 8) * Math.PI * 2;
    grid.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0.01, 0), new THREE.Vector3(Math.sin(t) * radius, 0.01, Math.cos(t) * radius)]), lineMat));
  }
  grid.position.copy(origin);
  g.add(grid);
  const edge = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, 1.2, 128, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.12, side: THREE.DoubleSide }),
  );
  edge.position.copy(origin).add(new THREE.Vector3(0, 0.6, 0));
  g.add(edge);
  const below = new THREE.Mesh(new THREE.CircleGeometry(400, 64), new THREE.MeshBasicMaterial({ color: 0x090b16 }));
  below.rotation.x = -Math.PI / 2;
  below.position.copy(origin).add(new THREE.Vector3(0, -2, 0));
  g.add(below);
  return g;
}

const WAYMARK_COLORS: Record<string, number> = { A: 0xff4d4d, B: 0xffe14d, C: 0x4da6ff, D: 0xc77dff, One: 0xff4d4d, Two: 0xffe14d, Three: 0x4da6ff, Four: 0xc77dff };
// See tools/Extract/GroupMotion.cs: how a shared group moves a piece in the piece's own axes.
interface MotionPart { on: boolean; by: number[]; frames: number; curve: number; way: number }
interface GroupMotion { frame: number[]; shift: MotionPart; turn: MotionPart; scale: MotionPart }
interface Motion extends GroupMotion { into: THREE.Matrix4; back: THREE.Matrix4; now: THREE.Matrix4; stale: boolean }

function motionOf(m: GroupMotion): Motion {
  const back = new THREE.Matrix4().fromArray(m.frame);
  return { ...m, back, into: back.clone().invert(), now: new THREE.Matrix4(), stale: true };
}

const movesOf = (list: string): number[] => list ? list.split('_').map(Number) : [];

// How far along a part is: out and back when it swings, over and over when it does not.
function partShare(p: MotionPart, seconds: number): number {
  // UNVERIFIED: way 2 (debris in Dancing Mad, a piece in Bahamut) is unread, so those keep their place.
  if (!p.on || p.frames <= 0 || p.way > 1) return 0;
  const laps = seconds * 30 / p.frames;
  let x = laps % 1;
  if (p.way === 1 && Math.floor(laps) % 2) x = 1 - x;
  return p.curve === 1 ? x * x * (3 - 2 * x) : x;
}

const motionTurn = new THREE.Euler(), motionScale = new THREE.Vector3();
function moved(m: Motion, seconds: number): THREE.Matrix4 {
  if (!m.stale) return m.now;
  m.stale = false;
  const a = partShare(m.shift, seconds), b = partShare(m.turn, seconds), c = partShare(m.scale, seconds);
  m.now.makeRotationFromEuler(motionTurn.set(m.turn.by[0] * b, m.turn.by[1] * b, m.turn.by[2] * b, 'ZYX'));
  m.now.scale(motionScale.set(1 + (m.scale.by[0] - 1) * c, 1 + (m.scale.by[1] - 1) * c, 1 + (m.scale.by[2] - 1) * c));
  m.now.setPosition(m.shift.by[0] * a, m.shift.by[1] * a, m.shift.by[2] * a);
  return m.now.premultiply(m.back).multiply(m.into);
}

// The game's waymark icons, A–D then 1–4.
const WAYMARK_ICON: Record<string, number> = { A: 61241, B: 61242, C: 61243, D: 61244, One: 61245, Two: 61246, Three: 61247, Four: 61248 };
const WAYMARK_TEXT: Record<string, string> = { A: 'A', B: 'B', C: 'C', D: 'D', One: '1', Two: '2', Three: '3', Four: '4' };

function waymarkMesh(m: Waymark): THREE.Object3D {
  const g = new THREE.Group();
  const color = WAYMARK_COLORS[m.slot] ?? 0xffffff;
  const letter = m.slot.length === 1;
  const geo = letter ? new THREE.RingGeometry(1.05, 1.25, 48) : new THREE.RingGeometry(0.95, 1.15, 4, 1, Math.PI / 4);
  const ring = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, forceSinglePass: true, opacity: 0.9 }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.03;
  g.add(ring);
  const icon = WAYMARK_ICON[m.slot] ? iconUrl(WAYMARK_ICON[m.slot]) : null;
  let map: THREE.Texture;
  if (icon) {
    map = new THREE.TextureLoader().load(icon);
    map.colorSpace = THREE.SRGBColorSpace;
  } else {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = `#${color.toString(16).padStart(6, '0')}`;
    ctx.font = 'bold 96px sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(WAYMARK_TEXT[m.slot] ?? m.slot, 64, 70);
    map = new THREE.CanvasTexture(canvas);
  }
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false }));
  sprite.scale.set(1.4, 1.4, 1);
  sprite.position.y = 1.4;
  g.add(sprite);
  g.position.set(m.x, m.y, m.z);
  return g;
}

function joinedMesh(look: string, meshes: THREE.Mesh[]): THREE.Mesh {
  const merged = meshes.length > 1;
  const mesh = new THREE.Mesh(merged ? mergeGeometries(meshes.map(placedGeometry)) : meshes[0].geometry, meshes[0].material);
  // Most looks of a large arena belong to one mesh; copying those shapes takes over a second.
  if (!merged) { mesh.matrixAutoUpdate = false; mesh.matrix.copy(meshes[0].matrixWorld); mesh.matrixWorld.copy(meshes[0].matrixWorld); }
  mesh.name = 'joined';
  mesh.userData.merged = merged;
  mesh.userData.moves = movesOf(look.slice(0, look.indexOf(' ')));
  return mesh;
}

// A piece's shape where it stands. A mirrored piece has its triangles turned back round.
function placedGeometry(mesh: THREE.Mesh): THREE.BufferGeometry {
  const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
  const index = g.index;
  if (index && mesh.matrixWorld.determinant() < 0)
    for (let i = 0; i < index.count; i += 3) { const a = index.getX(i); index.setX(i, index.getX(i + 1)); index.setX(i + 1, a); }
  return g;
}

type SceneryEffect = { name: string; path: string; position: number[]; rotation: number[]; scale: number[] };

// UNVERIFIED: how fast these glide, in texture widths a second.
const scrolling: { texture: THREE.Texture; u: number; v: number }[] = [];
function scrollMasks(dt: number): void {
  for (const s of scrolling) { s.texture.offset.x = (s.texture.offset.x + s.u * dt) % 1; s.texture.offset.y = (s.texture.offset.y + s.v * dt) % 1; }
}

// The space dome (n4gw_…_spa) of Futures Rewritten: its grey clouds pulse every two seconds through six
// hues while the weather is 106, in Ultimate Relativity and Crystallize Time, and rest dark blue
// otherwise. UNVERIFIED: read off one recording of each. The pulses keep time with the scenario, not the weather:
// Crystallize Time starts with the first hue and Ultimate Relativity, whose weather comes 2 s later, with the second.
const PULSING_WEATHER = 106;
const skies: THREE.MeshBasicMaterial[] = [];
const SKY_HUES = [127, 200, 240, 288, 348, 47];
function tintSkies(since: number | null, clock: number): void {
  const t = clock - 1.73, k = Math.floor(t / 2), resting = since === null || k < 0 || 1.73 + 2 * k < since;
  const hue = resting ? 236 : SKY_HUES[k % SKY_HUES.length];
  const fade = resting ? 0.12 : 0.4 * Math.exp(-0.9 * (t - 2 * k));
  for (const sky of skies) sky.color.setHSL(hue / 360, 1, 0.5).multiplyScalar(fade);
}

// UNVERIFIED, fitted to pictures of Dancing Mad: how bright a dome is whose light stands only in its blank second
// layer (all three nebulae look the same, though their constants differ sixteenfold), and a scrolling one's gain.
const NEBULA = 0.5, SCROLLED_SKY = 5;

// The blank picture is 72 bytes; the smallest real one of both arenas is 387.
const BLANK = 100;

// bg.shpk: a picture, or two with a layout and colour each, blended by the vertices. Colour and picture multiply as
// stored, the vertices' own colours are added less a half, and only that is squared to light. It glows by its picture
// squared, times its emissive colour and its mask.
interface Ground { diffuse?: number[]; multiDiffuse?: number[]; uvScale?: number[]; emissive?: number[]; multiEmissive?: number[]; painted?: number[] }
function drawGround(material: THREE.MeshStandardMaterial, data: Ground, layered: boolean): void {
  const second = layered && material.aoMap || material.map!, scale = data.uvScale ?? [1, 1, 1, 1], painted = !!data.painted;
  if (layered && material.aoMap) { second.colorSpace = THREE.SRGBColorSpace; second.anisotropy = 8; material.aoMap = null; }
  const pair = (first?: number[], other?: number[]) => [first, other].map((v) => new THREE.Vector3(...rgb(v ?? [0])));
  const uniforms = { second: { value: second }, layerGlow: { value: pair(data.emissive, data.multiEmissive) }, layerScale: { value: new THREE.Vector4(...scale) }, layerTint: { value: pair(data.diffuse ?? [1], data.multiDiffuse ?? data.diffuse ?? [1]) } };
  const mask = material.emissiveMap;
  if (mask) { mask.colorSpace = THREE.NoColorSpace; material.emissiveMap = null; Object.assign(uniforms, { mask: { value: mask } }); }
  material.userData.layerUniforms = uniforms;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `${layered ? 'attribute vec2 uv1;\nattribute float _blend;\nvarying vec3 vSecond;\n' : ''}${painted ? 'attribute vec4 _paint;\nvarying vec3 vPaint;\n' : ''}${shader.vertexShader}`
      .replace('#include <uv_vertex>', `#include <uv_vertex>\n${layered ? 'vSecond = vec3(uv1, _blend);' : ''}${painted ? 'vPaint = _paint.rgb - 0.5;' : ''}`);
    shader.fragmentShader = `uniform sampler2D second${mask ? ', mask' : ''};\nuniform vec4 layerScale;\nuniform vec3 layerTint[2], layerGlow[2];\n${layered ? 'varying vec3 vSecond;\n' : ''}${painted ? 'varying vec3 vPaint;\n' : ''}${shader.fragmentShader}`
      .replace('#include <map_fragment>', `vec4 ground = sRGBTransferOETF(texture2D(map, vMapUv * layerScale.xy));
vec3 groundGlow = ground.rgb * ground.rgb * layerGlow[0]${mask ? ' * texture2D(mask, vMapUv * layerScale.xy).r' : ''};
ground.rgb *= layerTint[0];
${layered ? `vec4 upper = sRGBTransferOETF(texture2D(second, vSecond.xy * layerScale.zw));
groundGlow = mix(groundGlow, upper.rgb * upper.rgb * layerGlow[1], vSecond.z);
ground = mix(ground, vec4(upper.rgb * layerTint[1], upper.a), vSecond.z);` : ''}
${painted ? 'ground.rgb = max(ground.rgb + vPaint, 0.0);' : ''}
diffuseColor *= vec4(ground.rgb * ground.rgb, ground.a);`)
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\ntotalEmissiveRadiance += groundGlow;');
  };
  material.customProgramCacheKey = () => `ground ${layered} ${painted} ${!!mask}`;
}

// crystal.shpk (ice, mirrors): its picture mixed with its surroundings, which it both reflects and glows by. The
// surroundings are six faces below each other in one picture. UNVERIFIED: which way up its normal map is.
function drawCrystal(material: THREE.MeshStandardMaterial, glow: number[], tint: number[], mirror: number, bumps: number): void {
  const faces = material.aoMap!;
  for (const t of [faces, material.map!]) t.colorSpace = THREE.NoColorSpace;
  faces.wrapS = faces.wrapT = THREE.ClampToEdgeWrapping;
  material.aoMap = null;
  material.normalScale.setScalar(bumps);
  const uniforms = { second: { value: faces }, glow: { value: new THREE.Vector3(...rgb(glow)) }, tint: { value: new THREE.Vector3(...rgb(tint)) }, mirror: { value: mirror } };
  material.userData.layerUniforms = uniforms;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = `uniform sampler2D second;\nuniform vec3 glow, tint;\nuniform float mirror;
vec3 surroundings(vec3 d) {
  vec3 a = abs(d); vec2 at; float face;
  if (a.x >= a.y && a.x >= a.z) { face = d.x > 0.0 ? 0.0 : 1.0; at = vec2(d.x > 0.0 ? -d.z : d.z, -d.y) / a.x; }
  else if (a.y >= a.z) { face = d.y > 0.0 ? 2.0 : 3.0; at = vec2(d.x, d.y > 0.0 ? d.z : -d.z) / a.y; }
  else { face = d.z > 0.0 ? 4.0 : 5.0; at = vec2(d.z > 0.0 ? d.x : -d.x, -d.y) / a.z; }
  return texture2D(second, vec2(at.x * 0.5 + 0.5, (face + clamp(at.y * 0.5 + 0.5, 0.01, 0.99)) / 6.0), -4.0).rgb;
}
${shader.fragmentShader}`
      .replace('#include <emissivemap_fragment>', `vec3 around = surroundings(inverseTransformDirection(reflect(-normalize(vViewPosition), normal), viewMatrix));
vec3 ice = mix(texture2D(map, vMapUv).rgb, around * around, mirror);
diffuseColor.rgb = ice * tint * ice * tint;
totalEmissiveRadiance += ice * ice * glow;`);
  };
  material.customProgramCacheKey = () => 'crystal';
}

// Applies the colours a background material carries. UNVERIFIED readings of the game's shaders, but for the backdrop's.
function shadeAsGame(material: THREE.Material): THREE.Material {
  // Seen at a slant, the floor's fine lines blur into bands without it.
  if (material instanceof THREE.MeshStandardMaterial)
    for (const t of [material.map, material.emissiveMap, material.normalMap]) if (t) t.anisotropy = 8;
  const data = material.userData as { shader?: string; diffuse?: number[]; emissive?: number[]; scroll?: number[]; layers?: number[]; multiDiffuse?: number[]; multiEmissive?: number[]; uvScale?: number[]; painted?: number[]; mirror?: number[]; normalScale?: number[] } & BackdropData;
  if (!(material instanceof THREE.MeshStandardMaterial) || !data.shader) return material;
  if ((data.shader === 'lightshaft.shpk' || data.shader === 'verticalfog.shpk') && material.map) {
    const drawn = data.shader === 'verticalfog.shpk' ? fogMaterial(material.name, data, material.map) : shaftMaterial(material.name, data, material.map, material.emissiveMap ?? material.map);
    drawn.userData = material.userData;
    material.dispose();
    return drawn;
  }
  // A piece with no diffuse colour but an emissive one shows its texture as light: the space
  // dome around the arena is drawn this way, and lit it came out black.
  const dark = data.diffuse && Math.max(...data.diffuse) === 0;
  const glows = data.emissive && Math.max(...data.emissive) > 0;
  if (dark && (glows || Math.max(...data.multiEmissive ?? [0]) > 0) && material.map && !material.emissiveMap) {
    const blank = Number(material.map.userData.bytes) < BLANK;
    const glow = glows ? new THREE.Color(...rgb(data.emissive!)) : blank ? new THREE.Color(...rgb(data.multiEmissive!)) : new THREE.Color(NEBULA, NEBULA, NEBULA);
    if (data.shader === 'bguvscroll.shpk') glow.multiplyScalar(SCROLLED_SKY);
    const sky = new THREE.MeshBasicMaterial({ name: material.name, map: material.map, side: material.side, alphaTest: material.alphaTest, fog: blank && !glows, color: glow.multiplyScalar(1 / Math.max(1, glow.r, glow.g, glow.b)) });
    sky.userData = material.userData;
    const [u, v] = data.uvScale ?? [1, 1];
    if (u !== 1 || v !== 1) {
      sky.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv *= vec2(${u.toFixed(4)}, ${v.toFixed(4)});`);
      };
      sky.customProgramCacheKey = () => `dome ${u} ${v}`;
    }
    // Plain light without a picture (Trine's rings) shows through the fog above it: drawn after the fog's plane.
    // UNVERIFIED how: by the fog's own formula they lie too deep to be seen, but the game shows them.
    if (blank) sky.transparent = true;
    if (/_a3_spa\d/.test(material.name)) skies.push(sky);
    // UNVERIFIED: the weather tints this dome like the clouds'; strength and colour fitted to a recording's stars.
    if (/n4gw_a0_spa\d/.test(material.name)) sky.color.setRGB(0.5, 1.2, 2);
    material.dispose();
    return sky;
  }
  if (data.shader === 'crystal.shpk' && material.map && material.aoMap && data.emissive) {
    drawCrystal(material, data.emissive, data.diffuse ?? [1, 1, 1], data.mirror?.[0] ?? 1, data.normalScale?.[0] ?? 1);
    return material;
  }
  // bg.shpk's emissive colour glows only through its mask (the extractor writes it as the
  // emissive map): unmasked, the floors came out far brighter and greener than retail.
  // A blank second picture (4×4, white) stands for no layer: drawn, it made the edge of Dancing Mad's P1 floor a white
  // ring, which the game doesn't show. Its nebulae have one too.
  const layered = !!data.layers && !(material.aoMap && Number(material.aoMap.userData.bytes) < BLANK);
  if (data.layers && !layered) material.aoMap = null;
  const ground = /^bg(uvscroll)?\.shpk$/.test(data.shader) && (data.shader === 'bg.shpk' || !material.emissiveMap) && !!material.map;
  const metal = METALS.find((m) => m.name.test(material.name)), by = (v: number[] | undefined, k: number[]) => v && rgb(v).map((c, i) => c * k[i]);
  if (ground) drawGround(material, metal ? { ...data, diffuse: by(data.diffuse, metal.lit), multiDiffuse: by(data.multiDiffuse, metal.lit), emissive: by(data.emissive, metal.glow), multiEmissive: by(data.multiEmissive, metal.glow) } : data, layered);
  else if (layered) material.aoMap = null;
  else if (data.diffuse) material.color.multiply(new THREE.Color(...rgb(data.diffuse)));
  if (material.emissiveMap && data.emissive) {
    material.emissiveMap.colorSpace = THREE.NoColorSpace;
    // The constant is HDR (an hourglass's is 36, 16, 64): clamped per channel it went white, so
    // it is scaled to keep its hue. UNVERIFIED: full brightness at the brightest channel.
    const glow = new THREE.Color(...rgb(data.emissive));
    material.emissive.copy(glow).multiplyScalar(1 / Math.max(1, glow.r, glow.g, glow.b));
    if (data.shader === 'bguvscroll.shpk') {
      // The mask glides over the piece (an hourglass's sand). UNVERIFIED: how see-through it is.
      const [u, v] = data.scroll ?? [];
      if (u || v) scrolling.push({ texture: material.emissiveMap, u: u ?? 0, v: v ?? 0 });
      // Its constant is HDR (0, 9, 9) and its mask mostly dark. UNVERIFIED: how much of it shows, by eye.
      material.emissiveIntensity = Math.sqrt(Math.max(1, glow.r, glow.g, glow.b));
      material.transparent = material.forceSinglePass = true;
      material.opacity = 0.7;
    }
  } else material.emissive.setRGB(0, 0, 0);
  return material;
}

// A light placed in the territory's layout (tools/Extract), named like the models so the layer
// filter switches it with its piece. Only the spotlights over the arena are kept: each light costs
// every lit material a shader pass, and those carry the floor's colour.
function lightLamp(lamp: THREE.SpotLight, asGame: boolean): void {
  const { color, intensity, decay } = (lamp.userData.lamps as { color: THREE.Color; intensity: number; decay: number }[])[asGame ? 1 : 0];
  lamp.color.copy(color); lamp.intensity = intensity; lamp.decay = decay;
}
type LayoutLight = { name: string; type: string; position: number[]; direction: number[]; color: number[]; intensity: number; cone: number };
const FLOOR_LIGHT = 8, MOST_LIGHTS = 6;
const FLOOR_POINTS = [[0, 0], ...Array.from({ length: 8 }, (_, i) => [12 * Math.sin(i * Math.PI / 4), 12 * Math.cos(i * Math.PI / 4)])];
function layoutLight(l: LayoutLight, origin: THREE.Vector3): THREE.Object3D | null {
  if (l.type !== 'Spot') return null;
  // A lamp high up counts by where its light lands.
  const fall = l.position[1] > 60 && l.direction[1] < 0 ? (l.position[1] - origin.y) / -l.direction[1] : 0;
  if (Math.hypot(l.position[0] + l.direction[0] * fall - origin.x, l.position[2] + l.direction[2] * fall - origin.z) > 30) return null;
  const color = new THREE.Color().setRGB(l.color[0] / 255, l.color[1] / 255, l.color[2] / 255, THREE.SRGBColorSpace);
  // UNVERIFIED: the game's intensity scale and cone, matched by eye to retail's floor colour.
  const spot = new THREE.SpotLight(color, l.intensity * 0.14, 0, THREE.MathUtils.degToRad(l.cone), 0.3, 0);
  spot.name = THREE.PropertyBinding.sanitizeNodeName(l.name);
  spot.userData.light = true;
  spot.userData.full = spot.intensity;
  spot.userData.lamps = [{ color, intensity: spot.intensity, decay: 0 }, { color: squared(l.color, new THREE.Color()), intensity: l.intensity * GAME_LIGHT, decay: 2 }];
  const aim = new THREE.Vector3().fromArray(l.direction).normalize(), way = new THREE.Vector3();
  spot.userData.floor = FLOOR_POINTS.map(([x, z]) => {
    way.set(origin.x + x - l.position[0], origin.y - l.position[1], origin.z + z - l.position[2]).normalize();
    return way.dot(aim) > Math.cos(spot.angle) ? spot.intensity * Math.max(0, -way.y) : 0;
  });
  spot.position.fromArray(l.position);
  spot.target.position.fromArray(l.direction).multiplyScalar(10);
  spot.add(spot.target);
  return spot;
}

function rgb(v: number[]): [number, number, number] { return [v[0] ?? 1, v[1] ?? v[0] ?? 1, v[2] ?? v[0] ?? 1]; }
