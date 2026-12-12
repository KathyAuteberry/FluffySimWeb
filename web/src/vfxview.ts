import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { VfxSystem, debug, type Effect } from './vfx';

// Shows one effect at the origin, with a tether target 8 m east, replaying it every few seconds.
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(devicePixelRatio);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x15171c);
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 500);
camera.position.set(6, 7, 10);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(2, 1, 0);
scene.add(new THREE.GridHelper(20, 20, 0x444444, 0x2a2a2a));
const target = new THREE.Mesh(new THREE.SphereGeometry(0.2), new THREE.MeshBasicMaterial({ color: 0x4488ff }));
target.position.set(8, 0, 0);
scene.add(target);
const vfx = new VfxSystem();
scene.add(vfx.group);
const params = new URLSearchParams(location.search);
const input = document.getElementById('path') as HTMLInputElement;
const info = document.getElementById('info')!;
input.value = params.get('path') ?? 'vfx/channeling/eff/chn_d1049_quick01k1.avfx';
const replay = Number(params.get('replay') ?? 0);
// An omen's owner scale: radius, or half width,1,length for rectangles.
const scale = (params.get('scale') ?? '1').split(',').map(Number);
if (params.get('only')) debug.only = new Set(params.get('only')!.split(',').map(Number));
let effect: Effect | null = null;
let age = 0;
async function play(): Promise<void> {
  if (effect) vfx.remove(effect);
  age = 0;
  effect = await vfx.spawn(input.value.trim(), {
    position: (out) => out.set(0, 0, 0), rotation: () => 0,
    scale: new THREE.Vector3(scale[0], scale[1] ?? 1, scale[2] ?? scale[0]),
    // Only tethers have a second actor; elsewhere a target point means the owner.
    target: input.value.includes('/channeling/') ? (out) => out.copy(target.position) : undefined,
    bodyHeight: () => 0.85,
  });
  info.textContent = effect ? '' : 'not extracted';
}
document.getElementById('play')!.onclick = () => { history.replaceState(null, '', `?path=${encodeURIComponent(input.value.trim())}`); void play(); };
void play();
(window as unknown as { __vfx: unknown }).__vfx = { vfx, scene, camera, controls };
let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  age += dt;
  if (replay > 0 && age > replay) void play();
  const w = innerWidth, h = innerHeight;
  if (renderer.domElement.width !== Math.floor(w * devicePixelRatio)) { renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); }
  controls.update();
  vfx.update(dt, camera);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
