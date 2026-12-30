import * as THREE from 'three';
import type { LearnNote, LearnSheet, LearnState, LearnStep, Snapshot, Status } from './types';
import type { Keys } from './keys';
import type { Hotbar } from './hotbar';
import { actionIconUrl, statusIconUrl, statusInfo } from './gamedata';
import { esc } from './escape';
import { t } from './i18n';
import { actionName, statusName } from './names';
import { gradeTitle, hearOrder, simText } from './simtext';
import { COLORS, LearnGround, stepColor, URGENT } from './learn-ground';

export interface LearnDoes { resume(): void; again(): void; reroll(): void; watch(): void; play(): void; menu(): void }

const GRADES: Record<string, [string, string]> = {
  OnTime: ['On time', 'good'], Late: ['Late', 'late'], WrongPlace: ['Wrong place', 'bad'], WrongFacing: ['Wrong facing', 'bad'], Failed: ['Failed', 'bad'],
};
// The sim has one grade for a spot not reached and a button not pressed.
const graded = (s: { grade: string; press: boolean }): [string, string] => (s.press && s.grade === 'WrongPlace' ? ['Not pressed', 'bad'] : GRADES[s.grade] ?? [s.grade, 'bad']);
const CUES: Record<string, [string, string]> = {
  LookAway: ['Look away', 'eye'], LookAt: ['Look at it', 'eye'], Face: ['Face this way', 'arrow'], StandStill: ['Stop. Don’t do anything', 'hand'], KeepMoving: ['Keep moving', 'run'],
};
const ICONS: Record<string, string> = {
  eye: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  arrow: '<path d="M12 21V4M5 11l7-7 7 7"/>',
  hand: '<path d="M8 3h8l5 5v8l-5 5H8l-5-5V8z"/><path d="M8 12h8"/>',
  run: '<path d="M4 6l6 6-6 6M12 6l6 6-6 6"/>',
};
const icon = (name: string): string => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
const css = (hex: number): string => `#${hex.toString(16).padStart(6, '0')}`;
const secs = (s: number): string => Math.max(0, s).toFixed(1);

// How long a grade stays up, how long before a debuff goes off its row asks for attention, and how long
// after it the row stays; and how many rows show.
const GRADE_SECONDS = 2, SOON = 5, DONE = 4, ROWS = 5;
// A row given longer ago than this is no news: the page was hidden meanwhile.
const JUST_GIVEN = 2;

// Learn Mode's interface. Every order, text, note, pause and grade is the sim's own (SimHost.Learn.cs).
export class Learn {
  readonly ground = new LearnGround();
  private readonly root = document.getElementById('learn')!;
  private readonly marks = document.getElementById('learn-marks')!;
  private readonly parts: Record<string, HTMLElement> = {};
  private readonly written = new Map<HTMLElement, string>();
  private timeline: { time: number; name: string }[] = [];
  private sheet: LearnSheet | null = null;
  private celebrated = false;
  // The debuff list as drawn: its rows, where they stand (from its lower edge, which stays put), and which are no news.
  private readonly list = { rows: new Map<string, HTMLElement>(), tops: new Map<string, number>(), height: 0, order: '', known: new Set<string>(), since: 0, drawn: Infinity };
  // A bot plays the seat, to show how it goes.
  watching = false;

  constructor(private readonly keys: Keys, private readonly hotbar: Hotbar, private readonly does: LearnDoes) {
    for (const name of ['time', 'card', 'press', 'sheet', 'stop', 'report', 'watch']) {
      const e = this.parts[name] = document.createElement('div');
      e.id = `learn-${name}`;
      e.hidden = true;
      this.root.appendChild(e);
    }
    this.root.addEventListener('mousedown', (e) => e.preventDefault());
    this.root.addEventListener('click', (e) => {
      const what = (e.target as HTMLElement).closest<HTMLElement>('[data-does]')?.dataset.does as keyof LearnDoes | undefined;
      if (what) this.does[what]();
    });
  }

  // The timeline and the sheet come once: also heard while nothing is drawn.
  hear(snap: Snapshot | null): void {
    if (snap?.learn?.timeline) { this.timeline = snap.learn.timeline; this.celebrated = false; }
    if (snap?.learn?.sheet !== undefined) this.sheet = snap.learn.sheet;
    for (const s of snap?.learn ? [snap.learn.current, ...snap.learn.upcoming, ...snap.learn.actions] : []) if (s) hearOrder(s.label, s.text);
  }

  // Writes only what changed, so that what is on the page keeps its motion.
  private put(part: HTMLElement, html: string): boolean {
    part.hidden = !html;
    if (this.written.get(part) === html) return false;
    this.written.set(part, html);
    part.innerHTML = html;
    return true;
  }

  update(snap: Snapshot, camera: THREE.Camera): void {
    this.hear(snap);
    const learn = snap.learn, me = snap.actors?.find((a) => a.player);
    document.body.classList.toggle('learning', !!learn);
    this.root.hidden = !learn;
    if (!learn || !me) {
      this.ground.hide();
      this.put(this.marks, '');
      this.hotbar.ask([]);
      return;
    }
    const now = snap.t ?? 0;
    this.ground.update(learn, now, me);
    this.drawMarks(learn, now, me, camera);
    this.drawTime(learn, now, snap.speed ?? 1);
    this.drawCard(learn, now);
    this.drawPresses(learn, now);
    this.drawSheet(learn, now);
    this.drawStop(learn, me.statuses);
    this.drawReport(learn);
    this.put(this.parts.watch, this.watching && !learn.report ? `${t('A bot is playing your seat.')} <button type="button" data-does="play">${t('Let me try')}</button>` : '');
  }

  // The names, clocks and cues that stand at places in the arena.
  private drawMarks(learn: LearnState, now: number, me: { x: number; y: number; z: number }, camera: THREE.Camera): void {
    const w = innerWidth, h = innerHeight, items: { html: string; x: number; y: number; z: number; must?: boolean }[] = [];
    const step = learn.current;
    if (!learn.report) {
      const chain = [...(step ? [step] : []), ...learn.upcoming];
      chain.forEach((s, i) => {
        const now1 = s === step, left = s.deadline === undefined ? '' : `<b>${secs(s.deadline - now)}</b>`;
        const tone = now1 ? stepColor(s.reached, s.deadline === undefined ? undefined : s.deadline - now) : COLORS.next;
        items.push({ html: `<div class="spot ${now1 ? 'now' : ''}" style="--tone:${css(tone)}">${chain.length > 1 ? `<i>${i + 1}</i>` : ''}${now1 ? left : ''}</div>`, x: s.x!, y: me.y + (now1 ? 1.6 : 0), z: s.z!, must: now1 && !s.reached });
      });
      learn.cues.forEach((cue, i) => {
        const [text, sign] = CUES[cue.kind] ?? [cue.kind, 'arrow'], tip = this.ground.tips[i];
        if (cue.facing === undefined && ['LookAway', 'LookAt', 'Face'].includes(cue.kind)) return;
        const at = tip ?? { x: me.x, y: me.y + 3, z: me.z };
        items.push({ html: `<div class="cue ${cue.right ? 'right' : ''} ${cue.kind}">${icon(sign)}<span>${t(text)}</span><b>${secs(cue.resolves - now)}</b></div>`, x: at.x, y: at.y, z: at.z });
      });
    }
    this.put(this.marks, items.map((i) => `<div class="mark">${i.html}</div>`).join(''));
    const v = new THREE.Vector3();
    items.forEach((item, i) => {
      const e = this.marks.children[i] as HTMLElement;
      v.set(item.x, item.y, item.z).applyMatrix4(camera.matrixWorldInverse);
      const behind = v.z > 0;
      v.applyMatrix4(camera.projectionMatrix);
      let x = ((v.x + 1) / 2) * w, y = ((1 - v.y) / 2) * h;
      const outside = behind || x < 40 || x > w - 40 || y < 40 || y > h - 40;
      e.classList.toggle('away', outside && !!item.must);
      if (outside && item.must) {
        // Out of sight: at the edge of the screen, pointing to it.
        let dx = x - w / 2, dy = y - h / 2;
        if (behind) { dx = -dx; dy = Math.abs(dy) + 1; }
        const k = Math.min((w / 2 - 70) / Math.max(1, Math.abs(dx)), (h / 2 - (dy > 0 ? 200 : 130)) / Math.max(1, Math.abs(dy)));
        x = w / 2 + dx * k; y = h / 2 + dy * k;
        e.style.setProperty('--turn', `${Math.atan2(dx, -dy)}rad`);
      }
      e.style.display = behind && !item.must ? 'none' : '';
      e.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    });
  }

  // The fight's mechanics to scale, the next two by name.
  private drawTime(learn: LearnState, now: number, speed: number): void {
    const part = this.parts.time, marks = this.timeline;
    if (!marks.length) { this.put(part, ''); return; }
    const end = marks.at(-1)!.time + 3, start = learn.started < end ? learn.started : 0;
    const x = (t: number): number => THREE.MathUtils.clamp(((t - start) / (end - start)) * 100, 0, 100);
    const next = marks.findIndex((m) => m.time >= now);
    this.put(part, `<div class="track"><div class="gone"></div>${marks.map((m, i) => `<i class="${next < 0 || i < next ? 'done' : i === next ? 'next' : ''}" style="left:${x(m.time)}%" title="${esc(simText(m.name))}"></i>`).join('')}<div class="here"></div></div>
      <div class="names">${next < 0 ? `<span class="last">${t('Nothing left to come')}</span>` : [marks[next], marks[next + 1]].filter(Boolean).map((m, i) => `<span class="${i ? 'then' : ''}">${i ? t('then ') : ''}${esc(simText(m.name))} <b></b></span>`).join('')}<em></em></div>`);
    part.style.setProperty('--at', `${x(now)}%`);
    part.querySelectorAll('.names b').forEach((b, i) => { b.textContent = t('{n} s', { n: secs(marks[next + i].time - now) }); });
    part.querySelector('em')!.textContent = speed < 0.98 ? t('Slow motion') : speed > 1.02 ? t('Skipping ahead ×{n}', { n: speed.toFixed(0) }) : '';
  }

  private drawCard(learn: LearnState, now: number): void {
    const part = this.parts.card;
    if (learn.report || learn.paused) { this.put(part, ''); return; }
    const step = learn.current, last = learn.graded && now - learn.graded.at <= GRADE_SECONDS ? learn.graded : null;
    const line = (s: LearnStep, i: number): string => `<li><i>${i + (step ? 2 : 1)}</i><span>${esc(simText(s.text))}</span><b></b></li>`;
    this.put(part, `${last ? `<div class="grade ${graded(last)[1]}"><b>${t(graded(last)[0])}</b> ${esc(gradeTitle(last.title))}</div>` : ''}
      <div class="now ${step ? '' : 'idle'}">${step ? `<svg class="dial" viewBox="0 0 48 48"><circle cx="24" cy="24" r="20"/><circle class="left" cx="24" cy="24" r="20" pathLength="1"/><text x="24" y="25"></text></svg>` : ''}
        <div><p>${step ? esc(simText(step.text)) : t('Nothing to do yet. Watch what comes next.')}</p>${step ? '<small></small>' : ''}</div></div>
      ${learn.upcoming.length ? `<ol>${learn.upcoming.map(line).join('')}</ol>` : ''}${learn.notes.map(note).join('')}`);
    if (step) {
      const left = step.deadline === undefined ? undefined : step.deadline - now;
      part.style.setProperty('--tone', css(stepColor(step.reached, left)));
      part.style.setProperty('--left', String(left === undefined ? 1 : THREE.MathUtils.clamp(left / Math.max(0.1, step.deadline! - step.issued), 0, 1)));
      part.querySelector('text')!.textContent = left === undefined ? '' : left < 10 ? secs(left) : left.toFixed(0);
      const small = part.querySelector('small')!, say = t(step.reached ? (left === undefined ? 'You are there.' : 'You are there. Stay until it goes off.') : step.turn ? 'Right place. Now turn along the arrow.' : step.sprint ? 'Go, and Sprint!' : 'Go to the ring.');
      if (small.textContent !== say) small.textContent = say;
    }
    part.querySelectorAll('ol b').forEach((b, i) => { const due = learn.upcoming[i].deadline; b.textContent = due === undefined ? '' : t('{n} s', { n: secs(due - now) }); });
  }

  // What to press, large in the middle, and lit on the bar.
  private drawPresses(learn: LearnState, now: number): void {
    const shown = learn.report || learn.paused ? [] : learn.actions, part = this.parts.press;
    const buttons = shown.map((a) => this.hotbar.forAction(a.action!));
    this.hotbar.ask(buttons.filter((b, i) => b !== null && now >= (shown[i].press ?? 0)) as { bind: string }[]);
    this.put(part, shown.map((a, i) => {
      const url = actionIconUrl(a.action!) ?? (buttons[i] ? actionIconUrl(buttons[i]!.button.id) : null), key = buttons[i] ? this.keys.label(this.keys.keyOf(buttons[i]!.bind)) : '';
      return `<div class="press"><div class="face">${url ? `<img src="${url}" alt="">` : `<b>${esc(actionName(a.action!, a.name!).slice(0, 2))}</b>`}</div><p>${esc(simText(a.text))}</p>${buttons[i] ? `<kbd>${esc(key || t('click it'))}</kbd>` : `<small>${t('There is no button for this one here.')}</small>`}<em></em></div>`;
    }).join(''));
    shown.forEach((a, i) => {
      // Told ahead of its moment: count down to it, then to the last moment it still helps.
      const wait = (a.press ?? 0) - now, e = part.children[i] as HTMLElement, left = a.deadline === undefined ? undefined : a.deadline - now;
      e.classList.toggle('wait', wait > 0);
      if (wait > 0) { e.style.setProperty('--left', String(THREE.MathUtils.clamp(1 - wait / Math.max(0.1, a.press! - a.issued), 0, 1))); e.classList.remove('urgent'); e.querySelector('em')!.textContent = t('in {n} s', { n: secs(wait) }); return; }
      e.style.setProperty('--left', String(left === undefined ? 1 : THREE.MathUtils.clamp(left / Math.max(0.1, a.deadline! - a.issued), 0, 1)));
      e.classList.toggle('urgent', left !== undefined && left <= URGENT);
      e.querySelector('em')!.textContent = left === undefined ? '' : a.press === undefined ? t('{n} s', { n: secs(left) }) : t('Now!');
    });
  }

  // What the player's debuffs mean, soonest first, as the sim's sheet has it.
  private drawSheet(learn: LearnState, now: number): void {
    const part = this.parts.sheet, sheet = this.sheet, list = this.list;
    // Another run: what is there as it starts is nothing new.
    if (now < list.drawn) { list.known.clear(); list.since = now; }
    list.drawn = now;
    const rows = (sheet?.rows ?? []).map((r, i) => ({ ...r, key: `${i}|${r.given}|${r.status}` }))
      .filter((r) => r.given <= now && r.resolves > now - DONE).sort((a, b) => a.resolves - b.resolves);
    if (!sheet || !rows.length || learn.report || learn.paused) {
      // A pause takes the list away just after a row came: what lights it up waits for the list to be back.
      if (learn.paused && !part.hidden) for (const a of part.getAnimations({ subtree: true })) a.pause();
      part.hidden = true;
      if (!rows.length) { list.order = ''; list.height = 0; list.tops.clear(); }
      return;
    }
    // The last column says what to do about it, so that comes large; the others say what it is about.
    const last = sheet.columns.length - 1, more = rows.length - ROWS, shown = rows.slice(0, ROWS);
    if (!part.firstChild) part.innerHTML = '<ol></ol><p></p>';
    const ol = part.firstElementChild as HTMLElement, rest = part.lastElementChild as HTMLElement;
    const order = shown.map((r) => r.key).join();
    // Where the rows stood, also before a pause took the list away.
    const moves = order !== list.order;
    if (moves && !part.hidden) this.measure(part);
    if (part.hidden) for (const a of part.getAnimations({ subtree: true })) a.play();
    part.hidden = false;
    shown.forEach((r, i) => {
      let li = list.rows.get(r.key);
      if (!li) list.rows.set(r.key, li = document.createElement('li'));
      const url = r.status ? statusIconUrl(r.status, 0) : null;
      this.put(li, `${url ? `<img src="${url}" alt="">` : '<i></i>'}<div><b>${esc(simText(r.cells[last] ?? ''))}</b><small>${r.cells.slice(0, last).map((c, n) => (c ? `<span title="${esc(simText(sheet.columns[n] ?? ''))}">${esc(simText(c))}</span>` : '')).filter(Boolean).join(' · ')}</small></div><time></time>`);
      const left = r.resolves - now;
      li.className = left < 0 ? 'done' : left <= SOON ? 'soon' : left > 17 ? 'far' : '';
      li.lastElementChild!.textContent = left < 0 ? t('done') : t('{n} s', { n: secs(left) });
      if (ol.children[i] !== li) ol.insertBefore(li, ol.children[i] ?? null);
    });
    rest.hidden = more <= 0;
    rest.textContent = more > 0 ? t('{n} more later', { n: more }) : '';
    if (moves) {
      const here = new Set(shown.map((r) => r.key));
      for (const [key, li] of list.rows) if (!here.has(key)) { li.remove(); list.rows.delete(key); this.written.delete(li); }
      const before = new Map(list.tops), height = list.height;
      this.measure(part);
      this.settle(part, before, height, new Set(shown.filter((r) => !list.known.has(r.key) && r.given > list.since && r.given > now - JUST_GIVEN).map((r) => r.key)));
      list.order = order;
    }
    for (const r of rows) list.known.add(r.key);
  }

  private measure(part: HTMLElement): void {
    this.list.tops.clear();
    for (const [key, li] of this.list.rows) if (li.isConnected) this.list.tops.set(key, li.offsetTop - part.offsetHeight);
    this.list.height = part.offsetHeight;
  }

  // A row that has just come lights up and falls into its place; the others make room for it.
  private settle(part: HTMLElement, before: Map<string, number>, height: number, fresh: Set<string>): void {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches, glide = { duration: 280, easing: 'cubic-bezier(.2, .8, .3, 1)' };
    const grown = part.offsetHeight - height;
    if (!still && height && grown > 0) part.animate([{ clipPath: `inset(${grown}px 0 0 0 round 12px)` }, { clipPath: 'inset(0 0 0 0 round 12px)' }], glide);
    for (const [key, li] of this.list.rows) {
      if (fresh.has(key)) li.animate([{ backgroundColor: '#ffd140b0' }, { backgroundColor: '#ffd140b0', offset: 0.3 }, {}], { duration: 1200 });
      if (still) continue;
      const from = before.get(key), by = from === undefined ? 0 : from - this.list.tops.get(key)!;
      if (fresh.has(key)) li.animate([{ transform: 'translateY(-22px) scale(1.06)', opacity: 0 }, { transform: 'none' }], glide);
      else if (by) li.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], glide);
    }
  }

  private drawStop(learn: LearnState, mine: Status[]): void {
    const stop = learn.report ? undefined : learn.paused, rows = (stop?.rows ?? []).map((i) => this.sheet?.rows[i]).filter((r) => r !== undefined);
    if (!stop) { this.put(this.parts.stop, ''); return; }
    const title = rows.length ? t(rows.length > 1 ? 'You got new debuffs' : 'You got a new debuff') : stop.notes[0] ? simText(stop.notes[0].title) : t('Look at your debuffs');
    // Where the sim stops without a sheet, what the player has.
    const bare = rows.length || stop.notes.length ? [] : mine.filter((s) => statusInfo(s.id)?.visible !== false);
    this.put(this.parts.stop, `<section role="dialog" aria-label="${esc(title)}"><header>${t('Paused')}</header><h2>${esc(title)}</h2>
      ${rows.length && this.sheet ? sheetTable(this.sheet, rows) : ''}${stop.notes.map((n) => note(n, rows.length ? 0 : 1)).join('')}
      ${bare.length ? `<ul class="mine">${bare.map((s) => { const url = statusIconUrl(s.id, s.param); return `<li>${url ? `<img src="${url}" alt="">` : ''}${esc(statusName(s.id, s.name))}</li>`; }).join('')}</ul>` : ''}
      ${learn.current || learn.upcoming.length ? `<p class="then"><b>${t('Then:')}</b> ${esc(simText((learn.current ?? learn.upcoming[0]).text))}</p>` : ''}
      <button type="button" class="main" data-does="resume">${t('Got it, go on')} ${this.key('pause')}</button></section>`);
  }

  private key(id: string): string { const k = this.keys.label(this.keys.keyOf(id)); return k ? `<kbd>${esc(k)}</kbd>` : ''; }

  private drawReport(learn: LearnState): void {
    const r = learn.report;
    if (!r) { this.put(this.parts.report, ''); return; }
    const kinds = new Map<string, [number, string]>();
    for (const s of r.steps) { const [name, tone] = graded(s); kinds.set(name, [(kinds.get(name)?.[0] ?? 0) + 1, tone]); }
    const missed = r.steps.filter((s) => s.grade !== 'OnTime');
    const [title, tone] = this.watching ? ['That’s how it goes', 'good'] : r.cleared ? [missed.length ? 'Cleared' : 'Flawless', 'good'] : r.down ? ['You went down', 'bad'] : ['Run over', 'late'];
    const sub = this.watching ? t('Same seed, same debuffs: now you know what is coming.') : r.steps.length ? t('{n} of {all} steps on time', { n: r.steps.length - missed.length, all: r.steps.length }) : '';
    this.put(this.parts.report, `<section class="${tone}"><h2>${t(title)}</h2><p>${sub}</p>
      ${this.watching ? '' : `<div class="dots">${r.steps.map((s) => `<i class="${graded(s)[1]}" title="${esc(`${s.deadline === undefined ? '' : `${t('{n} s', { n: secs(s.deadline) })} · `}${t(graded(s)[0])} · ${simText(s.text)}`)}"></i>`).join('')}</div>
      <div class="chips">${[...kinds].map(([name, [n, c]]) => `<span class="${c}"><b>${n}</b> ${t(name)}</span>`).join('')}</div>
      ${missed.length ? `<h3>${t('What to work on')}</h3><ul>${missed.map((s) => `<li class="${graded(s)[1]}"><time>${s.deadline === undefined ? '' : t('{n} s', { n: secs(s.deadline) })}</time><b>${t(graded(s)[0])}</b><span>${esc(simText(s.text))}</span></li>`).join('')}</ul>` : ''}`}
      <div class="buttons">${this.watching ? `<button type="button" class="main" data-does="play">${t('Your turn')} ${this.key('restart')}</button>` : `<button type="button" class="main" data-does="again">${t('Try it again')} ${this.key('restart')}</button>`}
        <button type="button" data-does="reroll" title="${t('A new seed: other debuffs, other spots')}">${t('Mix it up')}</button>${this.watching ? '' : `<button type="button" data-does="watch" title="${t('The same run again, with a bot in your seat')}">${t('Show me')}</button>`}<button type="button" data-does="menu">${t('Menu')}</button></div></section>`);
    if (r.cleared && !this.watching && !this.celebrated) { this.celebrated = true; confetti(); }
  }
}

const note = (n: LearnNote, headed: number): string => `<div class="note">${headed ? '' : `<b>${esc(simText(n.title))}</b>`}${n.lines.map((l) => `<p>${esc(simText(l))}</p>`).join('')}</div>`;

function sheetTable(sheet: LearnSheet, rows: LearnSheet['rows']): string {
  return `<table><thead><tr>${sheet.columns.map((c) => `<th>${esc(simText(c))}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => {
    const url = r.status ? statusIconUrl(r.status, 0) : null;
    return `<tr>${sheet.columns.map((_, i) => `<td><span>${i === sheet.icon && url ? `<img src="${url}" alt="">` : ''}${esc(simText(r.cells[i] ?? ''))}</span></td>`).join('')}</tr>`;
  }).join('')}</tbody></table>`;
}

function confetti(): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = document.createElement('canvas'), g = canvas.getContext('2d')!;
  canvas.id = 'confetti';
  canvas.width = innerWidth; canvas.height = innerHeight;
  document.body.appendChild(canvas);
  const colors = ['#ffd140', '#5ce67a', '#8cbfff', '#cc8cff', '#ff8f7a'];
  const bits = Array.from({ length: 150 }, (_, i) => ({ x: i % 2 ? 0 : canvas.width, y: canvas.height * 0.75, vx: (i % 2 ? 1 : -1) * (200 + Math.random() * 700), vy: -500 - Math.random() * 700, turn: Math.random() * 6, spin: Math.random() * 12 - 6, color: colors[i % colors.length] }));
  let before = performance.now(), age = 0;
  const draw = (t: number): void => {
    const dt = Math.min(0.05, (t - before) / 1000);
    before = t; age += dt;
    g.clearRect(0, 0, canvas.width, canvas.height);
    if (age > 3.5) { canvas.remove(); return; }
    g.globalAlpha = Math.min(1, 3.5 - age);
    for (const b of bits) {
      b.vy += 900 * dt; b.vx *= 1 - 0.9 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.turn += b.spin * dt;
      g.setTransform(Math.cos(b.turn), Math.sin(b.turn), 0, 1, b.x, b.y);
      g.fillStyle = b.color; g.fillRect(-5, -3, 10, 6);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
}
