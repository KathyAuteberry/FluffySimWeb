import type { Actor, Snapshot, Status } from './types';
import type { PacketClient } from './client';
import { ROLES, ROLE_SHORT } from './roles';
import { esc } from './escape';
import { statusIconUrl, statusInfo } from './gamedata';
import { timeLeft } from './plain';
import { onLanguage, t } from './i18n';
import { actionName, lineText, speakerName, statusName } from './names';
import { eventText } from './simtext';

// DOM HUD: party list, the player's own statuses, event log. Boss casts show in the enemy list,
// as in game.
export class Hud {
  private readonly party = document.getElementById('party-list')!;
  private readonly self = document.getElementById('self-status')!;
  private readonly log = document.getElementById('event-log')!;
  private readonly clock = document.getElementById('clock')!;
  private readonly banner = document.getElementById('banner')!;
  private lastBanner = '';
  // What was last written: the browser hands innerHTML back reworded, so it never compares equal.
  private partyHtml = '';
  private selfHtml = '';
  private readonly talkEl = document.getElementById('talk')!;

  target: number | null = null;

  // What the pointer rests on. The lists are written anew under it, so it is looked up again each time.
  private readonly tip = document.getElementById('status-tip')!;
  private pointer: { x: number; y: number } | null = null;
  private tipShown = '';

  // The lines as they came, to be said again in another language.
  private readonly lines = new WeakMap<Element, string | (() => string)>();

  constructor() {
    onLanguage(() => { for (const line of this.log.children) this.writeLine(line, this.lines.get(line) ?? ''); });
    for (const list of [this.party, this.self]) {
      list.addEventListener('pointermove', (e) => { this.pointer = { x: e.clientX, y: e.clientY }; });
      list.addEventListener('pointerleave', () => { this.pointer = null; });
    }
  }

  private renderTip(actors: Actor[]): void {
    const icon = this.pointer && document.elementFromPoint(this.pointer.x, this.pointer.y)?.closest<HTMLElement>('.status');
    const who = icon?.closest<HTMLElement>('[data-id]')?.dataset.id;
    const actor = icon ? actors.find((a) => (who ? a.id === Number(who) : a.player)) : undefined;
    const status = actor?.statuses.find((s) => `${s.id}:${s.source}` === icon!.dataset.status);
    if (!icon || !status) {
      if (this.tipShown) { this.tip.hidden = true; this.tipShown = ''; }
      return;
    }
    const info = statusInfo(status.id), stacks = info && info.maxStacks > 0 && status.param > 0 ? t(status.param === 1 ? '{n} stack' : '{n} stacks', { n: status.param }) : '';
    const parts = [info?.name || statusName(status.id, status.name) || `Status ${status.id}`, info?.description ?? '', [stacks, timeLeft(status.remaining)].filter(Boolean).join(' · ')];
    const box = icon.getBoundingClientRect(), shown = [...parts, box.left, box.top].join('\n');
    if (shown === this.tipShown) return;
    this.tipShown = shown;
    this.tip.replaceChildren(...(['b', 'p', 'small'] as const).flatMap((tag, n) => (parts[n] ? [Object.assign(document.createElement(tag), { textContent: parts[n] })] : [])));
    this.tip.hidden = false;
    // Under the icon where there is room, or else over it.
    const { offsetWidth: w, offsetHeight: h } = this.tip, below = box.bottom + 8;
    this.tip.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, box.left))}px`;
    this.tip.style.top = `${below + h < innerHeight - 8 ? below : Math.max(8, box.top - h - 8)}px`;
  }

  // A press on a party member picks them.
  onPick(pick: (id: number) => void): void {
    this.party.addEventListener('pointerdown', (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id;
      if (id && e.button === 0) pick(Number(id));
    });
  }

  update(snap: Snapshot, client?: PacketClient): void {
    const said = client?.talk, line = said ? lineText(said.kind, said.row) : '';
    const parts = line ? [speakerName(said!.speaker), line] : [];
    if (this.talkEl.dataset.said !== parts.join('\n')) {
      this.talkEl.dataset.said = parts.join('\n');
      this.talkEl.replaceChildren(...parts.map((text, n) => Object.assign(document.createElement(n ? 'p' : 'b'), { textContent: text })));
      this.talkEl.style.display = line ? '' : 'none';
    }
    const actors = snap.actors ?? [];
    this.clock.textContent = snap.t !== undefined ? `${t(snap.status ?? '')} · t=${snap.t.toFixed(1)}s${snap.paused ? ` · ${t('paused')}` : ''}` : '';
    this.renderParty(actors);
    const me = actors.find((a) => a.player);
    const selfHtml = me ? statusRow(me.statuses, true) : '';
    if (selfHtml !== this.selfHtml) this.self.innerHTML = this.selfHtml = selfHtml;
    if (this.pointer || this.tipShown) this.renderTip(actors);
    for (const e of snap.events) this.addLog(e);
    const banner = snap.status === 'Succeeded' ? 'Cleared!' : snap.status === 'CompletedFailed' || snap.status === 'Frozen' ? 'Failed' : snap.status === 'RunningWithMistake' ? 'Mistake' : '';
    if (banner !== this.lastBanner) {
      this.lastBanner = banner;
      this.banner.textContent = t(banner);
      this.banner.className = banner ? `show ${snap.status}` : '';
    }
  }

  clearLog(): void { this.log.innerHTML = ''; }

  private writeLine(at: Element, line: string | (() => string)): void { at.textContent = typeof line === 'string' ? eventText(line) : line(); }

  // FluffySim's line, or the page's own as something to ask in whichever language is on.
  addLog(line: string | (() => string), bad = false): void {
    const div = document.createElement('div');
    this.lines.set(div, line);
    this.writeLine(div, line);
    const said = typeof line === 'string' ? line : '';
    if (bad || said.includes('died') || said.startsWith('[ERROR]') || said.includes('failed')) div.className = 'bad';
    else if (said.startsWith('[WARN]')) div.className = 'warn';
    this.log.prepend(div);
    while (this.log.childElementCount > 60) this.log.lastElementChild!.remove();
  }

  private renderParty(actors: Actor[]): void {
    const members = actors.filter((a) => a.role).sort((a, b) => ROLES.indexOf(a.role as never) - ROLES.indexOf(b.role as never));
    const html = members.map((a) => {
      const pct = a.maxHp > 0 ? (100 * a.hp) / a.maxHp : 0;
      return `<div data-id="${a.id}" class="member ${a.id === this.target ? 'targeted' : ''} ${a.player ? 'me' : ''} ${a.hp === 0 ? 'dead' : ''} role-${roleClass(a.role!)}">
        <span class="role">${ROLE_SHORT[a.role!] ?? a.role}</span>
        <div class="bars"><div class="hp"><div style="width:${pct}%"></div></div>
        ${a.cast ? `<div class="mini-cast"><div style="width:${(100 * a.cast.current) / Math.max(0.01, a.cast.bar ?? a.cast.total)}%"></div><span>${esc(actionName(a.cast.action, a.cast.name))}</span></div>` : ''}</div>
        <div class="statuses">${statusRow(a.statuses, false)}</div>
      </div>`;
    }).join('');
    if (html !== this.partyHtml) this.party.innerHTML = this.partyHtml = html;
  }

}

function statusRow(statuses: Status[], large: boolean): string {
  return statuses.filter((s) => statusInfo(s.id)?.visible !== false).map((s) => {
    const info = statusInfo(s.id);
    const icon = statusIconUrl(s.id, s.param);
    const time = s.remaining > 0 ? (s.remaining >= 60 ? `${Math.ceil(s.remaining / 60)}m` : Math.ceil(s.remaining).toString()) : '';
    return `<div class="status ${large ? 'large' : ''}" data-status="${s.id}:${s.source}" role="img" aria-label="${esc(info?.name || statusName(s.id, s.name) || String(s.id))}">
      ${icon ? `<img src="${icon}" onerror="this.replaceWith(Object.assign(document.createElement('b'),{textContent:${JSON.stringify(abbrev(s.name))}}))">` : `<b>${esc(abbrev(s.name))}</b>`}
      <span>${time}</span></div>`;
  }).join('');
}

function abbrev(name: string): string {
  return name.split(/\s+/).map((w) => w[0]).join('').slice(0, 3) || '?';
}

function roleClass(role: string): string {
  return role.endsWith('Tank') ? 'tank' : role.endsWith('Healer') ? 'healer' : 'dps';
}
