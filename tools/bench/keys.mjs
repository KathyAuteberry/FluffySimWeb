// node tools/bench/keys.mjs --scenario <id> [--web dir] [--seed 3] [--role 0] [--shots 14,20] [--out dir]
// Plays a fight with key presses: watches the autopilot's walk once, then walks it again with autopilot
// off, holding W, A, S and D as a player would from their own camera. --stay stands still instead.
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, loaded, options } from './launch.mjs';

const args = options(), web = resolve(String(args.web ?? join(dirname(fileURLToPath(import.meta.url)), '../../web')));
const id = String(args.scenario), seed = Number(args.seed ?? 3), out = resolve(String(args.out ?? join(tmpdir(), 'fluffysim-keys')));
const shots = String(args.shots ?? '').split(',').filter(Boolean).map(Number), [width, height] = String(args.size ?? '960x540').split('x').map(Number);
mkdirSync(out, { recursive: true });
const errors = [];
const { run, send, close, origin } = await launch({ web, out, width, height, browser: args.browser, heard: (m, p) => { if (m === 'Runtime.exceptionThrown') errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text); } });
const TICK = 6, CODES = { KeyW: 87, KeyA: 65, KeyS: 83, KeyD: 68 };
const step = `(async () => { const events = []; for (let i = 0; i < ${TICK}; i++) { __bench.step(1 / 60); events.push(...(__fsw.last?.events ?? [])); await new Promise((r) => setTimeout(r)); } const { last } = __fsw, me = last.actors?.find((a) => a.player); return { t: last.t, status: last.status, x: me?.x, z: me?.z, yaw: __fsw.controls.yaw, events }; })()`;
try {
  await send('Page.navigate', { url: `${origin}/?simpage&autostart&autopilot&movement=legacy&seed=${seed}&role=${args.role ?? 0}&scenario=${encodeURIComponent(id)}` });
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
  const told = [];
  const end = await play(async (s) => {
    told.push(...s.events.map((e) => `${s.t.toFixed(1)} s ${e}`));
    if (want.length && s.t >= want[0]) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(out, `${want.shift()}.png`), Buffer.from(data, 'base64'));
    }
    const goal = path.find((p) => p.t >= s.t + 0.1) ?? path.at(-1), dx = goal.x - s.x, dz = goal.z - s.z, far = Math.hypot(dx, dz);
    worst = Math.max(worst, far); if (far > 1) off++;
    const codes = new Set();
    if (far > 0.45 && !args.stay) {
      const forward = (dx * Math.sin(s.yaw) + dz * Math.cos(s.yaw)) / far, right = (-dx * Math.cos(s.yaw) + dz * Math.sin(s.yaw)) / far;
      if (forward > 0.38) codes.add('KeyW'); else if (forward < -0.38) codes.add('KeyS');
      if (right > 0.38) codes.add('KeyD'); else if (right < -0.38) codes.add('KeyA');
    }
    await hold(codes);
  });
  await hold(new Set());
  console.log(`  by keyboard: ${end.status} at ${end.t.toFixed(1)} s, ${presses} key presses, at most ${worst.toFixed(1)} m from the autopilot's walk`);
  for (const e of told.slice(0, 12)) console.log(`  ${e}`);
  for (const e of new Set(errors)) console.log(`  ${String(e).split('\n')[0]}`);
} finally { await close(); }
