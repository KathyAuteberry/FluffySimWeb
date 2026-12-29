import type { MpState } from './sim';
import { esc } from './escape';
import { LONGEST_NAME, playerName } from './name.ts';
import { JOBS, ROLES, ROLE_SHORT, roleColor } from './roles';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const css = (hex: number): string => `#${hex.toString(16).padStart(6, '0')}`;

// FluffySim's own server, as the plugin's DefaultRelay.
const DEFAULT_RELAY = 'mp.fluffysim.net';

// FluffySim's reasons, with the page's name for its bot switch.
export const pageWords = (reason: string): string => reason.replace('Debug AI bot', 'Autopilot');

export interface LobbyDoes {
  host(relay: string, name: string): void; join(relay: string, code: string, name: string): void; leave(): void;
  take(seat: number): void; standUp(): void;
}

// Playing together, in the menu: the link to a relay, then who sits where. Seats are taken by clicking them.
export class Lobby {
  private readonly relay = $<HTMLInputElement>('mp-relay');
  private readonly name = $<HTMLInputElement>('mp-name');
  private readonly code = $<HTMLInputElement>('mp-code');
  private written = '';

  constructor(params: URLSearchParams, private readonly does: LobbyDoes) {
    this.relay.value = params.get('relay') || localStorage.getItem('mp-relay') || DEFAULT_RELAY;
    this.name.maxLength = LONGEST_NAME;
    this.name.value = playerName(localStorage.getItem('mp-name') ?? '');
    this.code.value = params.get('code') ?? '';
    if (this.code.value) $<HTMLDetailsElement>('mp-box').open = true;
    $('mp-host').addEventListener('click', () => { this.remember(); does.host(this.relay.value, this.name.value); });
    $('mp-join').addEventListener('click', () => this.join());
    this.code.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.join(); });
    $('mp-leave').addEventListener('click', () => does.leave());
    $('mp-copy').addEventListener('click', () => {
      void navigator.clipboard.writeText($('mp-session').textContent!).then(() => { $('mp-copy').textContent = 'Copied'; setTimeout(() => { $('mp-copy').textContent = 'Copy'; }, 1500); }, () => {});
    });
    $('mp-seats').addEventListener('click', (e) => {
      const seat = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-seat]');
      if (seat?.classList.contains('mine')) does.standUp();
      else if (seat) does.take(Number(seat.dataset.seat));
    });
  }

  private join(): void {
    const code = this.code.value.trim().toUpperCase();
    if (!code) { this.code.focus(); return; }
    this.remember();
    this.does.join(this.relay.value, code, this.name.value);
  }

  private remember(): void {
    this.relay.value = this.relay.value.trim() || DEFAULT_RELAY;
    this.name.value = playerName(this.name.value);
    localStorage.setItem('mp-relay', this.relay.value);
    localStorage.setItem('mp-name', this.name.value);
  }

  // `seats`: a smaller duty's names for its seats, null for those it doesn't have.
  // `note`: said instead of how the session stands.
  render(s: MpState, seats?: (string | null)[], note = ''): void {
    const ready = s.inSession && s.connected && !!s.code && !s.waitingForHost && s.members.some((m) => m.me);
    $('mp-connect').hidden = s.inSession;
    $('mp-lobby').hidden = !s.inSession;
    $('mp-session').textContent = s.code ?? '';
    $('mp-copy').hidden = !s.code;
    const standing = s.members.filter((m) => !m.role), host = s.members.find((m) => m.host), me = s.members.find((m) => m.me);
    // Everyone's version has to match the host's: a guest sits down once theirs does.
    const odd = s.isHost ? s.members.find((m) => m.versionProblem) : host?.versionProblem ? host : undefined, barred = !s.isHost && !!odd;
    $('mp-status').textContent = note ? note : !s.inSession ? s.error ?? ''
      : s.reconnecting ? 'The connection dropped. Reconnecting…'
      : !s.connected || !s.code ? 'Connecting…'
      : s.waitingForHost || !me ? 'Waiting for the host to answer…'
      : odd ? odd.versionProblem!
      : s.error ? pageWords(s.error)
      : s.started ? s.isHost ? 'The fight is on. Stop it to change seats.' : 'The fight is on. Seats can be changed once the host stops it.'
      : s.waitingOn ? `Waiting for ${s.waitingOn}…`
      : s.checking ? 'Asking everyone if they are ready…'
      : !me.role ? 'Click a free seat to take it.'
      : standing.length ? `Waiting for ${standing.map((m) => m.name).join(', ')} to take a seat.`
      : s.isHost ? 'Everyone has a seat. Press Start when you are ready; bots play the free ones.' : `Ready. ${host?.name ?? 'The host'} starts the fight.`;
    const html = !ready ? '' : `<div class="seats">${ROLES.map((role, i) => {
      const label = seats ? seats[i] : ROLE_SHORT[role];
      if (!label) return '';
      const who = s.members.find((m) => m.role === role), locked = s.started || barred || (!!who && !who.me);
      const title = who?.me ? 'Your seat. Click to give it up.' : who ? `${who.name} sits here` : 'Take this seat';
      return `<button type="button" data-seat="${i}" class="${who?.me ? 'mine' : who ? 'taken' : 'free'}" style="--role:${css(roleColor(role))}" title="${esc(title)}" ${locked ? 'disabled' : ''}>
        <b>${esc(label)}</b><span>${who ? esc(who.name) : 'Free'}</span><small>${who ? `${who.me ? 'You' : who.host ? 'Host' : ''}${(who.me || who.host) && who.job && JOBS[who.job] ? ' · ' : ''}${JOBS[who.job ?? 0] ?? ''}` : 'a bot plays it'}</small></button>`;
    }).join('')}</div>${standing.length ? `<p>No seat yet: ${standing.map((m) => esc(m.name) + (m.me ? ' (you)' : m.host ? ' (host)' : '')).join(', ')}</p>` : ''}${s.members.filter((m) => m.versionProblem && m !== odd).map((m) => `<p>${esc(m.versionProblem!)}</p>`).join('')}`;
    if (html === this.written) return;
    // Drawn anew under a keyboard user's hands, the same seat keeps the focus.
    const held = (document.activeElement as HTMLElement | null)?.dataset?.seat;
    this.written = html;
    $('mp-seats').innerHTML = html;
    if (held) $('mp-seats').querySelector<HTMLElement>(`[data-seat="${held}"]`)?.focus();
  }
}
