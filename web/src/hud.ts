import type { Actor, Snapshot, Status } from './types';
import type { PacketClient } from './client';
import { ROLES, ROLE_SHORT } from './roles';
import { esc } from './escape';
import { statusIconUrl, statusInfo } from './gamedata';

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

  // A press on a party member picks them.
  onPick(pick: (id: number) => void): void {
    this.party.addEventListener('pointerdown', (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id;
      if (id && e.button === 0) pick(Number(id));
    });
  }

  update(snap: Snapshot, client?: PacketClient): void {
    const talk = client?.talk?.text ?? '';
    if (this.talkEl.textContent !== talk) { this.talkEl.textContent = talk; this.talkEl.style.display = talk ? '' : 'none'; }
    const actors = snap.actors ?? [];
    this.clock.textContent = snap.t !== undefined ? `${snap.status ?? ''} · t=${snap.t.toFixed(1)}s${snap.paused ? ' · paused' : ''}` : '';
    this.renderParty(actors);
    const me = actors.find((a) => a.player);
    const selfHtml = me ? statusRow(me.statuses, true) : '';
    if (selfHtml !== this.selfHtml) this.self.innerHTML = this.selfHtml = selfHtml;
    for (const e of snap.events) this.addLog(e);
    const banner = snap.status === 'Succeeded' ? 'Cleared!' : snap.status === 'CompletedFailed' || snap.status === 'Frozen' ? 'Failed' : snap.status === 'RunningWithMistake' ? 'Mistake' : '';
    if (banner !== this.lastBanner) {
      this.lastBanner = banner;
      this.banner.textContent = banner;
      this.banner.className = banner ? `show ${snap.status}` : '';
    }
  }

  clearLog(): void { this.log.innerHTML = ''; }

  addLog(line: string): void {
    const div = document.createElement('div');
    div.textContent = line;
    if (line.includes('died') || line.startsWith('[ERROR]') || line.includes('failed')) div.className = 'bad';
    else if (line.startsWith('[WARN]')) div.className = 'warn';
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
        ${a.cast ? `<div class="mini-cast"><div style="width:${(100 * a.cast.current) / Math.max(0.01, a.cast.bar ?? a.cast.total)}%"></div><span>${esc(a.cast.name)}</span></div>` : ''}</div>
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
    const title = esc(`${s.name || info?.name || s.id}${info?.description ? '\n' + info.description : ''}`);
    return `<div class="status ${large ? 'large' : ''}" title="${title}">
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
