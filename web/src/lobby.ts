import type { MpState } from './sim';
import { esc } from './escape';
import { t } from './i18n';
import { jobName } from './names';
import { simText } from './simtext';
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
      void navigator.clipboard.writeText($('mp-session').textContent!).then(() => { $('mp-copy').textContent = t('Copied'); setTimeout(() => { $('mp-copy').textContent = t('Copy'); }, 1500); }, () => {});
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
  // `loading`: this guest's page is still preparing the fight.
  render(s: MpState, seats?: (string | null)[], note = '', loading = false): void {
    const ready = s.inSession && s.connected && !!s.code && !s.waitingForHost && s.members.some((m) => m.me);
    $('mp-connect').hidden = s.inSession;
    $('mp-lobby').hidden = !s.inSession;
    $('mp-session').textContent = s.code ?? '';
    $('mp-copy').hidden = !s.code;
    const standing = s.members.filter((m) => !m.role), host = s.members.find((m) => m.host), me = s.members.find((m) => m.me);
    // Everyone's version has to match the host's: a guest sits down once theirs does.
    const odd = s.isHost ? s.members.find((m) => m.versionProblem) : host?.versionProblem ? host : undefined, barred = !s.isHost && !!odd;
    $('mp-status').textContent = note ? note : !s.inSession ? simText(s.error ?? '')
      : s.reconnecting ? t('The connection dropped. Reconnecting…')
      : !s.connected || !s.code ? t('Connecting…')
      : s.waitingForHost || !me ? t('Waiting for the host to answer…')
      : odd ? simText(odd.versionProblem!)
      : s.error ? simText(pageWords(s.error))
      : s.started ? t(s.isHost ? 'The fight is on. Stop it to change seats.' : 'The fight is on. Seats can be changed once the host stops it.')
      : s.waitingOn ? t('Waiting for {who}…', { who: s.waitingOn })
      : s.checking ? t('Asking everyone if they are ready…')
      : !me.role ? t('Click a free seat to take it.')
      : standing.length ? t('Waiting for {who} to take a seat.', { who: standing.map((m) => m.name).join(', ') })
      : s.isHost ? t('Everyone has a seat. Press Start when you are ready; bots play the free ones.')
      : loading ? t('Your browser is still preparing the fight. The host can already start it.') : host ? t('Ready. {host} starts the fight.', { host: host.name }) : t('Ready. The host starts the fight.');
    const html = !ready ? '' : `<div class="seats">${ROLES.map((role, i) => {
      const label = seats ? seats[i] : ROLE_SHORT[role];
      if (!label) return '';
      const who = s.members.find((m) => m.role === role), locked = s.started || barred || (!!who && !who.me);
      const title = who?.me ? t('Your seat. Click to give it up.') : who ? t('{name} sits here', { name: who.name }) : t('Take this seat');
      return `<button type="button" data-seat="${i}" class="${who?.me ? 'mine' : who ? 'taken' : 'free'}" style="--role:${css(roleColor(role))}" title="${esc(title)}" ${locked ? 'disabled' : ''}>
        <b>${esc(label)}</b><span>${who ? esc(who.name) : t('Free')}</span><small>${who ? `${who.me ? t('You') : who.host ? t('Host') : ''}${(who.me || who.host) && who.job && JOBS[who.job] ? ' · ' : ''}${who.job && JOBS[who.job] ? esc(jobName(who.job, JOBS[who.job])) : ''}` : t('a bot plays it')}</small></button>`;
    }).join('')}</div>${standing.length ? `<p>${t('No seat yet: {who}', { who: standing.map((m) => { const name = esc(m.name); return m.me ? t('{name} (you)', { name }) : m.host ? t('{name} (host)', { name }) : name; }).join(', ') })}</p>` : ''}${s.members.filter((m) => m.versionProblem && m !== odd).map((m) => `<p>${esc(simText(m.versionProblem!))}</p>`).join('')}`;
    if (html === this.written) return;
    // Drawn anew under a keyboard user's hands, the same seat keeps the focus.
    const held = (document.activeElement as HTMLElement | null)?.dataset?.seat;
    this.written = html;
    $('mp-seats').innerHTML = html;
    if (held) $('mp-seats').querySelector<HTMLElement>(`[data-seat="${held}"]`)?.focus();
  }
}
