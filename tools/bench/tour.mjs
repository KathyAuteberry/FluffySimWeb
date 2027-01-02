#!/usr/bin/env node
// Plays every fight whose id contains --filter once, and lists what the page could not show: files it asked for
// in vain, files outside the fight's list (a visitor's browser lacks those), errors, actors without a model,
// telegraphs and tethers drawn with a stand-in.
//   node tools/bench/tour.mjs [--filter "Futures Rewritten (Ultimate)"] [--every 5] [--from 2] [--until 300]
//     [--size 960x540] [--seed 7] [--query pose=…] [--out dir] [--part 1/2]
// Writes <out>/<fight>/<seconds>.png every --every seconds, and <out>/tour.json.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, loaded, options } from './launch.mjs';
import { lists } from './lists.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = options();
const web = resolve(args.web ?? join(here, '../../web'));
const [width, height] = (args.size ?? '960x540').split('x').map(Number);
const out = resolve(args.out ?? join(tmpdir(), 'fsw-tour'));
const seed = Number(args.seed ?? 7), every = Number(args.every ?? 5), from = Number(args.from ?? 2), dt = Number(args.dt ?? 1 / 30);
mkdirSync(out, { recursive: true });

// Runs in the page, once a frame.
function watch() {
  const seen = window.__seen = new Map(), gaps = window.__gaps = new Map();
  // Orders from the sim that the page has no answer to.
  const known = new Set([0x23, 0x2F, 0x22, 0x3F, 0x5FB, 0x19D, 0x199, 0x6A, 0x197, 0x1F6, 0xB7, 0xDF]), { client } = window.__fsw, control = client.control.bind(client);
  client.control = (actor, category, ...rest) => { if (!known.has(category)) note(`unanswered control 0x${category.toString(16)}`); control(actor, category, ...rest); };
  const note = (what) => { const t = window.__fsw.last.t, s = seen.get(what); if (s) { s.until = t; s.frames++; } else seen.set(what, { from: t, until: t, frames: 1 }); };
  window.__bench.watch = () => {
    const { last, view } = window.__fsw, { models, effects } = view;
    for (const e of last.events ?? []) note(`event: ${e}`);
    if (last.status !== 'Running') note(`status ${last.status}`);
    // What the sim still shows and whose effect has nothing left on screen: the whole time, and the blank part.
    const wanted = (key, path, effect) => {
      const seen = effect.particles.some((p) => p.material.opacity > 0.03);
      const g = gaps.get(key) ?? { path, from: last.t, blank: 0, longest: 0, at: 0 };
      gaps.set(key, g);
      if (last.t - (g.until ?? last.t) > 0.3) g.blank = 0;
      g.until = last.t;
      g.blank = seen ? 0 : g.blank || last.t;
      if (!seen && last.t - g.blank > g.longest) { g.longest = last.t - g.blank; g.at = g.blank; }
    };
    for (const p of view.lastPlays?.values() ?? []) if (!p.settled && !p.seen) { p.seen = true; if (!view.playsOf(p).length) note(`no effects for map effect ${p.slot.toString(16)} ${p.timeline.toString(16)}|${p.state.toString(16)}, group ${view.mapEffectGroups.get(p.slot)}`); }
    for (const [key, l] of effects.live) if (l.effect) wanted(key, l.path, l.effect);
    for (const [group, held] of effects.groups?.running ?? []) for (const [sub, h] of held) if (h.effect && h.running) wanted(`${group}:${sub}`, h.path, h.effect);
    for (const a of last.actors ?? []) {
      const shown = view.actors.get(a.id);
      if (a.hostile && a.targetable && a.hp > 0 && a.bnpcBase && !shown?.root.visible) note(`targetable but not seen: ${a.bnpcBase} ${a.displayName ?? a.name}`);
      if (!shown?.root.visible) continue;
      if (a.hostile && a.targetable && a.hp > 0 && a.bnpcBase && !document.querySelector(`#enemy-list [data-id="${a.id}"]`)) note(`seen but not in the enemy list: ${a.bnpcBase} ${a.displayName ?? a.name}`);
      if (a.bnpcBase && !models.empty(a.bnpcBase) && !models.has(a.bnpcBase) && !models.copies(a.bnpcBase)) note(`no model: ${a.bnpcBase} ${a.displayName ?? a.name}`);
      if (a.role && !models.hasHuman(a.job)) note(`no model: job ${a.job}`);
      if (a.bnpcBase && a.cast && models.has(a.bnpcBase) && !models.castLoop(a.bnpcBase, a.cast.action)) note(`no cast animation: ${a.bnpcBase} ${a.displayName ?? a.name}, ${a.cast.action} ${a.cast.name}`);
      if (a.cast?.omen && view.castOmens.get(a.id)?.group.visible) note(`stand-in telegraph: ${a.cast.action} ${a.cast.name} ${a.cast.omen}`);
    }
    for (const [key, v] of view.vfxOmens) if (v.group.visible) note(`stand-in telegraph: ${key.split('@')[0]}`);
    if (view.tethers.children.length) note(`stand-in tether: ${[...new Set((last.tethers ?? []).map((t) => t.id))]}`);
    for (const o of last.eobjs ?? []) if (!o.hidden && !effects.eobjEffects.has(o.eobj)) note(`nothing for event object ${o.eobj}`);
  };
}

const failed = new Set(), errors = [], asked = new Set(), unlisted = lists(web);
const heard = (method, p) => {
  if (method === 'Network.requestWillBeSent') asked.add(decodeURIComponent(new URL(p.request.url, 'http://x').pathname));
  if (method === 'Network.responseReceived') {
    const { url, status, mimeType } = p.response, at = new URL(url, 'http://x').pathname;
    if (at.startsWith('/assets/') && (status >= 400 || (mimeType === 'text/html' && !at.endsWith('.html')))) failed.add(at);
  }
  if (method === 'Runtime.exceptionThrown') errors.push(String(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).slice(0, 400));
  if (method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(p.type)) errors.push(p.args.map((a) => a.value ?? a.description).join(' ').slice(0, 400));
};

const index = JSON.parse(readFileSync(join(web, 'public/data/dump/index.json'), 'utf8')).scenarios;
const file = join(out, 'tour.json');
const report = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
// --part 2/3 plays every third fight, from the second on: parts can run side by side.
const [part, parts] = String(args.part ?? '1/1').split('/').map(Number);
const { run, send, close, origin } = await launch({ web, out, width, height, browser: args.browser, heard });
try {
  await send('Network.enable');
  for (const { id } of index.filter((s) => s.id.toLowerCase().includes(String(args.filter ?? 'Futures Rewritten (Ultimate)').toLowerCase())).filter((_, i) => i % parts === part - 1)) {
    failed.clear(); errors.length = 0; asked.clear();
    const began = Date.now(), dir = join(out, id.replace(/[^\p{L}\p{N}]+/gu, '_'));
    await send('Page.navigate', { url: `${origin}/?simpage&autostart&autopilot&seed=${seed}&scenario=${encodeURIComponent(id)}${args.query ? `&${args.query}` : ''}` });
    await new Promise((r) => { setTimeout(r, 500); });
    await loaded(run);
    const stuck = setInterval(() => { void run('JSON.stringify([document.getElementById("load-status").textContent, __fsw.last?.t, __fsw.last?.status])').then((s) => console.error("still loading", s)); }, 60000);
    await run(`__bench.load(${dt})`);
    clearInterval(stuck);
    if (await run('__fsw.last.scenario') !== id) { console.log(`${id}: not in the page's menu`); continue; }
    const loadedIn = (Date.now() - began) / 1000;
    await run(`(${watch})()`);
    await run(`__bench.restart(${seed})`);
    const until = Number(args.until ?? 300), shots = Array.from({ length: Math.ceil((until - from) / every) }, (_, n) => from + n * every);
    await run(`__bench.play(${JSON.stringify({ dt, until, shots, settle: true, detail: false, draw: false })})`);
    mkdirSync(dir, { recursive: true });
    for (const t of await run('Object.keys(__bench.shots)')) writeFileSync(join(dir, `${t.padStart(3, '0')}.png`), Buffer.from((await run(`__bench.shots[${t}]`)).split(',')[1], 'base64'));
    const seen = await run('[...__seen].map(([what, s]) => ({ what, ...s }))'), end = await run('({ t: __fsw.last.t, status: __fsw.last.status, memory: performance.memory?.usedJSHeapSize / 1e6 })');
    report[id] = { ...end, loadedIn, seen, gaps: await run('[...__gaps].map(([key, g]) => ({ key, ...g })).filter((g) => g.longest > 0.7 || (g.key.startsWith("lockon") && !g.blank))'), failed: [...failed], unlisted: [...asked].filter(unlisted(id)), asked: asked.size, errors: [...new Set(errors)] };
    writeFileSync(file, JSON.stringify(report, null, 1));
    console.log(`\n${id}: ${end.status} at ${end.t.toFixed(1)} s, loaded in ${loadedIn.toFixed(0)} s, ${end.memory?.toFixed(0)} MB of script memory`);
    for (const s of seen) if (!s.what.startsWith('status Succeeded')) console.log(`  ${s.from.toFixed(1)}–${s.until.toFixed(1)} s  ${s.what}`);
    for (const f of failed) console.log(`  missing file ${f}`);
    for (const f of report[id].unlisted) console.log(`  not in its list ${f}`);
    for (const e of new Set(errors)) console.log(`  ${e.split('\n')[0]}`);
  }
} finally { await close(); }
