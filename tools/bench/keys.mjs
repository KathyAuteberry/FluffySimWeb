// node tools/bench/keys.mjs --scenario <id> [--web dir] [--seed 3] [--role 0] [--job 32] [--press 27.5:Digit1,40:Shift+KeyE] [--shots 14,20] [--out dir]
// Plays a fight with key presses: watches the autopilot's walk once, then walks it again with autopilot
// off, holding W, A, S and D as a player would from their own camera. --stay stands still instead.
// --press presses more keys at those seconds: the hotbar's, by where they sit on the board.
// --still 41.6-50 walks nowhere between those seconds, for a cast. Digit3@100/82 first puts the pointer on that spot of the floor (x, z).
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, loaded, options } from './launch.mjs';

const args = options(), web = resolve(String(args.web ?? join(dirname(fileURLToPath(import.meta.url)), '../../web')));
const id = String(args.scenario), seed = Number(args.seed ?? 3), out = resolve(String(args.out ?? join(tmpdir(), 'fluffysim-keys')));
const shots = String(args.shots ?? '').split(',').filter(Boolean).map(Number), [width, height] = String(args.size ?? '960x540').split('x').map(Number);
mkdirSync(out, { recursive: true });
const [stillFrom, stillTo] = String(args.still ?? '0-0').split('-').map(Number);
const buttons = String(args.press ?? '').split(',').filter(Boolean).map((p) => { const [t, press] = p.split(':'), [key, spot] = press.split('@'); return { t: Number(t), key, spot: spot?.split('/').map(Number) }; });
const errors = [];
const { run, send, close, origin } = await launch({ web, out, width, height, browser: args.browser, heard: (m, p) => { if (m === 'Runtime.exceptionThrown') errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text); } });
const TICK = 6, CODES = { KeyW: 87, KeyA: 65, KeyS: 83, KeyD: 68 };
const step = `(async () => { const events = []; let recasts; for (let i = 0; i < ${TICK}; i++) { __bench.step(1 / 60); events.push(...(__fsw.last?.events ?? [])); if (__fsw.last?.recasts?.length) recasts = __fsw.last.recasts; await new Promise((r) => setTimeout(r)); } const { last } = __fsw, me = last.actors?.find((a) => a.player); return { t: last.t, status: last.status, x: me?.x, z: me?.z, yaw: __fsw.controls.yaw, events, recasts, mine: me?.statuses.map((x) => x.id + ' ' + x.name + ' ' + x.remaining.toFixed(0)) }; })()`;
try {
  await send('Page.navigate', { url: `${origin}/?simpage&autostart&autopilot&movement=legacy&seed=${seed}&role=${args.role ?? 0}${args.job ? `&job=${args.job}` : ''}&scenario=${encodeURIComponent(id)}` });
  await new Promise((r) => { setTimeout(r, 500); });
  await loaded(run);
  await run('__bench.load(1 / 60)');
  const play = async (each) => {
    await run(`__bench.restart(${seed})`);
    let s, begun = false;
    do { s = await run(step); begun ||= s.status === 'Running' && s.t < 1; if (begun) await each(s); } while (!begun || s.status === 'Running');
    return s;
  };
  const path = [];
  const auto = await play(async (s) => { path.push(s); });
  console.log(`${id}: autopilot ${auto.status} at ${auto.t.toFixed(1)} s`);
  await run('document.getElementById("autopilot").click()');
  const down = new Set(), want = [...shots];
  let presses = 0, worst = 0, off = 0;
  const hold = async (codes) => {
    for (const code of Object.keys(CODES)) {
      if (codes.has(code) === down.has(code)) continue;
      const on = codes.has(code);
      await send('Input.dispatchKeyEvent', { type: on ? 'keyDown' : 'keyUp', code, key: code[3].toLowerCase(), windowsVirtualKeyCode: CODES[code] });
      if (on) { down.add(code); presses++; } else down.delete(code);
    }
  };
  const tap = async (key) => {
    const code = key.split('+').at(-1), windowsVirtualKeyCode = code.at(-1).charCodeAt(0), modifiers = (key.includes('Alt+') ? 1 : 0) | (key.includes('Ctrl+') ? 2 : 0) | (key.includes('Shift+') ? 8 : 0);
    for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, code, key: code.at(-1).toLowerCase(), windowsVirtualKeyCode, modifiers });
  };
  const told = [], due = [...buttons];
  const end = await play(async (s) => {
    told.push(...s.events.map((e) => `${s.t.toFixed(1)} s ${e}`));
    while (due.length && s.t >= due[0].t) {
      const { key, spot } = due.shift();
      if (spot) {
        const [x, y] = await run(`(() => { const { camera } = __fsw.view, v = camera.position.clone().set(${spot[0]}, 0, ${spot[1]}).project(camera); return [(v.x + 1) / 2 * innerWidth, (1 - v.y) / 2 * innerHeight]; })()`);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      }
      await tap(key);
    }
    if (want.length && s.t >= want[0]) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(out, `${want.shift()}.png`), Buffer.from(data, 'base64'));
    }
    const goal = path.find((p) => p.t >= s.t + 0.1) ?? path.at(-1), dx = goal.x - s.x, dz = goal.z - s.z, far = Math.hypot(dx, dz);
    worst = Math.max(worst, far); if (far > 1) off++;
    const codes = new Set();
    if (far > 0.45 && !args.stay && !(s.t >= stillFrom && s.t < stillTo)) {
      const forward = (dx * Math.sin(s.yaw) + dz * Math.cos(s.yaw)) / far, right = (-dx * Math.cos(s.yaw) + dz * Math.sin(s.yaw)) / far;
      if (forward > 0.38) codes.add('KeyW'); else if (forward < -0.38) codes.add('KeyS');
      if (right > 0.38) codes.add('KeyD'); else if (right < -0.38) codes.add('KeyA');
    }
    await hold(codes);
  });
  await hold(new Set());
  if (args.log) for (const l of new Set(await run("[...document.querySelectorAll('#event-log div')].map((d) => d.textContent)"))) console.log(`  log: ${l}`);
  console.log(`  by keyboard: ${end.status} at ${end.t.toFixed(1)} s, ${presses} key presses, at most ${worst.toFixed(1)} m from the autopilot's walk`);
  for (const e of told.slice(0, 12)) console.log(`  ${e}`);
  for (const e of new Set(errors)) console.log(`  ${String(e).split('\n')[0]}`);
} finally { await close(); }
