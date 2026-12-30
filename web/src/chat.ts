// The session's chat. FluffySim holds the lines and all rules about them (sim Host/SimHost.Chat.cs); this draws
// them. What others write goes on the page as plain text only, and nothing of it is stored or logged.
import { bust, command } from './commands.ts';
import { live, t } from './i18n.ts';
import type { Keys } from './keys';
import type { Sim } from './sim';

export interface ChatLine { id: number; sender: string; name: string; seat: string | null; text: string; at: number; own: boolean }
export interface ChatMember { id: string; name: string; seat: string | null; muted: boolean }
export interface ChatState {
  status: 'NoSession' | 'Ready' | 'Disconnected' | 'HostWithoutChat';
  host: boolean; max: number; unread: number;
  // The oldest and newest line there are, 0 for none; ours that are under way, and that never arrived.
  first: number; last: number; sending: number[]; lost: number[];
  others: ChatMember[];
}
// `lines`: those after the newest the page had, or `all` of them.
export interface ChatNews { stamp: number; all: boolean; state: ChatState; lines: ChatLine[] }
export type SendResult = 'Sent' | 'Empty' | 'TooLong' | 'TooFast' | 'Unavailable';
// The page's own reasons besides the sim's.
export type Refusal = SendResult | 'NoCommand' | 'Alone';

// The camera's longer leash.
export interface Cammy { on(): boolean; set(on: boolean): void; say(text: () => string): void }

// What the page knows of the chat, kept up from the news.
export class ChatLog {
  stamp = 0;
  lines: ChatLine[] = [];
  state: ChatState | null = null;

  get newest(): number { return this.lines.at(-1)?.id ?? 0; }

  hear(news: ChatNews): void {
    this.stamp = news.stamp;
    this.state = news.state;
    this.lines = [...(news.all ? [] : this.lines), ...news.lines].filter((l) => news.state.first > 0 && l.id >= news.state.first);
  }
}

const HEADING_EVERY = 5 * 60_000;
// Lines by one writer stand under one heading, for a while.
export function heads(before: ChatLine | undefined, line: ChatLine): boolean {
  return !before || before.sender !== line.sender || before.seat !== line.seat || line.at - before.at > HEADING_EVERY;
}

export const called = (who: { name: string; seat: string | null }): string => (who.seat ? `${who.seat} ${who.name}` : who.name);

const COUNT_FROM_END = 40;
// The line under the box: what stands in the way of sending, or how much room is left.
export function hint(state: Pick<ChatState, 'status' | 'max'>, length: number, refused: Refusal | null): { text: string; warn: boolean } {
  if (refused === 'NoCommand') return { text: t('There is no such command.'), warn: true };
  if (refused === 'Alone') return { text: t('Nobody else is here. Use “Play together” in the menu to chat.'), warn: true };
  if (state.status === 'HostWithoutChat') return { text: t('The host’s FluffySim has no chat yet.'), warn: true };
  if (state.status === 'Disconnected') return { text: t('Not connected to the server.'), warn: true };
  if (refused === 'TooLong') return { text: t('Too long: {n}/{max}', { n: length, max: state.max }), warn: true };
  if (refused === 'TooFast') return { text: t('Too fast. Wait a moment, then press Enter again.'), warn: true };
  if (refused === 'Unavailable') return { text: t('Not sent. Press Enter to try again.'), warn: true };
  return { text: length >= state.max - COUNT_FROM_END ? `${length}/${state.max}` : '', warn: length > state.max };
}

// Japanese input confirms a conversion with Enter. Safari ends the conversion before it reports the key, as 229.
export const sends = (e: Pick<KeyboardEvent, 'key' | 'isComposing' | 'keyCode' | 'repeat'>): boolean =>
  e.key === 'Enter' && !e.repeat && !e.isComposing && e.keyCode !== 229;

const NOBODY = { status: 'NoSession', max: 200 } as const;
const ASK_EVERY_MS = 150;

function make<K extends keyof HTMLElementTagNameMap>(tag: K, into: HTMLElement, className = '', text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  into.append(el);
  return el;
}

function button(into: HTMLElement, className: string, text: string, does: () => void): HTMLButtonElement {
  const b = make('button', into, className, text);
  b.type = 'button';
  b.addEventListener('click', does);
  return b;
}

export class Chat {
  private readonly log = new ChatLog();
  private readonly keys: Keys;
  private readonly sim: () => Sim | null;
  private readonly cammy: Cammy;
  private readonly tab: HTMLButtonElement;
  private readonly badge: HTMLElement;
  private readonly tabKey: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly list: HTMLElement;
  private readonly members: HTMLElement;
  private readonly muteButton: HTMLButtonElement;
  private readonly box: HTMLInputElement;
  private readonly note: HTMLElement;
  private readonly drawn = new Map<number, HTMLElement>();
  private readonly begun = new Set<string>();
  private open = false;
  private asking = false;
  private pending = false;
  // Open without a session: only the box, until the cursor leaves it.
  private alone = false;
  private refused: Refusal | null = null;
  private shownMembers = '';

  constructor(keys: Keys, sim: () => Sim | null, cammy: Cammy) {
    this.keys = keys;
    this.cammy = cammy;
    this.sim = sim;
    const root = make('div', document.body);
    root.id = 'chat';
    this.tab = button(root, 'tab', '', () => this.show(true));
    const tab = make('span', this.tab);
    this.badge = make('b', this.tab);
    this.tabKey = make('kbd', this.tab);
    this.panel = make('section', root);
    const header = make('header', this.panel);
    const heading = make('h2', header);
    this.muteButton = button(header, '', '', () => { this.members.hidden = !this.members.hidden; this.draw(); });
    const close = button(header, 'close', '–', () => this.show(false));
    this.members = make('div', this.panel, 'members');
    this.members.hidden = true;
    this.list = make('div', this.panel, 'lines');
    this.list.setAttribute('role', 'log');
    this.box = make('input', this.panel);
    this.box.type = 'text';
    this.box.autocomplete = 'off';
    this.note = make('p', this.panel);
    this.note.setAttribute('role', 'status');

    // Not focused by a click: Space and Enter would press the button again, and the box keeps the keyboard.
    root.addEventListener('mousedown', (e) => { if ((e.target as HTMLElement).closest('button, .members')) e.preventDefault(); });
    this.box.addEventListener('focus', () => { this.keys.letGo(); this.begun.clear(); });
    this.box.addEventListener('blur', () => { if (this.alone) this.leave(); });
    this.box.addEventListener('input', () => { this.refused = null; this.drawNote(); });
    for (const type of ['keydown', 'keyup', 'keypress'] as const) this.box.addEventListener(type, (e) => { e.stopPropagation(); });
    this.box.addEventListener('keydown', (e) => this.type(e));
    keys.listen(() => this.draw());
    setInterval(() => void this.ask(), ASK_EVERY_MS);
    live(() => {
      tab.textContent = heading.textContent = t('Chat');
      this.panel.setAttribute('aria-label', t('Chat'));
      this.muteButton.textContent = t('Mute');
      this.muteButton.title = t('Hide what someone writes, for you only, until you leave the session');
      close.title = t('Close the chat');
      close.setAttribute('aria-label', close.title);
      this.box.setAttribute('aria-label', t('Message'));
      this.box.title = t('Enter sends and gives the keyboard back to the game. Shift+Enter sends and lets you go on typing.');
      this.shownMembers = '';
      this.drawn.clear();
      this.list.replaceChildren();
      this.draw();
    });
  }

  private get status(): ChatState['status'] { return this.log.state?.status ?? 'NoSession'; }

  // Opens the chat with the cursor in its box. False where there is nothing to write to.
  write(): boolean {
    if (this.status === 'HostWithoutChat') return false;
    this.alone = this.status === 'NoSession';
    this.show(true);
    this.box.focus();
    return true;
  }

  // The restart key does nothing for a guest: it opens the chat instead.
  writeAsGuest(): boolean { return this.status !== 'NoSession' && this.log.state?.host === false && this.write(); }

  private leave(): void {
    this.alone = this.open = false;
    this.box.value = '';
    this.refused = null;
    this.draw();
  }

  private show(open: boolean): void {
    this.open = open;
    if (!open) this.box.blur();
    this.draw();
    if (open) this.list.scrollTop = this.list.scrollHeight;
    void this.ask();
  }

  private get seen(): boolean { return this.open && !document.hidden && this.list.getClientRects().length > 0; }

  private async ask(): Promise<void> {
    const sim = this.sim();
    if (!sim || this.asking) return;
    this.asking = true;
    try {
      const news = await sim.chatNews(this.log.stamp, this.log.newest, this.seen);
      if (news) this.hear(news);
    } catch { /* the sim's own trouble, told elsewhere */ } finally { this.asking = false; }
  }

  private hear(news: ChatNews): void {
    const was = this.log.state?.status ?? 'NoSession';
    this.log.hear(news);
    if (news.all) { this.drawn.clear(); this.list.replaceChildren(); }
    const now = news.state.status;
    if (was === 'NoSession' && now !== 'NoSession') {
      this.alone = false;
      this.open = true;
      // Nobody here has been told.
      if (this.cammy.on()) { this.cammy.set(false); this.cammy.say(() => t('Cammy is off: you have joined a session.')); }
    }
    if (was !== 'NoSession' && now === 'NoSession') {
      this.box.blur();
      this.box.value = '';
      this.refused = null;
      this.members.hidden = true;
    }
    this.draw();
  }

  private type(e: KeyboardEvent): void {
    // A key held since before the box had the keyboard, for running, isn't meant for it.
    if (!e.repeat) this.begun.add(e.code);
    else if (!this.begun.has(e.code)) { e.preventDefault(); return; }
    if (e.key === 'Escape' && !e.isComposing) this.box.blur();
    else if (sends(e)) { e.preventDefault(); void this.send(e.shiftKey); }
  }

  private async send(stay: boolean): Promise<void> {
    if (this.pending) return;
    this.pending = true;
    const text = this.box.value, order = command(text);
    let result: Refusal = 'Unavailable';
    try { result = order === null ? await this.say(text) : order === 'cammy' ? await this.toggleCammy() : 'NoCommand'; } catch { /* not sent */ }
    this.pending = false;
    const taken = result === 'Sent' || result === 'Empty';
    this.refused = taken ? null : result;
    // Typing may have gone on meanwhile.
    if (taken) this.box.value = this.box.value.startsWith(text) ? this.box.value.slice(text.length) : this.box.value;
    if (taken && !(stay && result === 'Sent')) this.box.blur();
    if (result === 'Sent') this.list.scrollTop = this.list.scrollHeight;
    this.drawNote();
    void this.ask();
  }

  private async say(text: string): Promise<SendResult | 'Alone'> {
    if (this.status === 'NoSession') return text.trim() ? 'Alone' : 'Empty';
    return await this.sim()?.chatSend(text) ?? 'Unavailable';
  }

  // In a session it goes on only once everyone has been told.
  private async toggleCammy(): Promise<SendResult> {
    const on = !this.cammy.on(), sim = this.sim();
    if (on && sim && this.status !== 'NoSession') {
      const told = await sim.chatSend(bust(sim.mpState().members.find((m) => m.me)?.name || 'Someone'));
      if (told !== 'Sent') return told;
    }
    this.cammy.set(on);
    this.cammy.say(() => t(on ? 'Cammy is on. Zoom out as far as you dare.' : 'Cammy is off. Welcome back.'));
    return 'Sent';
  }

  private draw(): void {
    const state = this.log.state, there = this.alone || this.status !== 'NoSession';
    for (const part of [this.list, this.muteButton]) part.hidden = this.alone;
    this.tab.hidden = !there || this.open;
    this.panel.hidden = !there || !this.open;
    if (!state || this.alone) { this.box.disabled = false; this.box.placeholder = t('Message'); this.drawNote(); return; }
    const key = this.keys.label(this.keys.keyOf('chat') ?? (state.host ? null : this.keys.keyOf('restart')));
    this.tabKey.textContent = key;
    this.badge.textContent = state.unread ? String(state.unread) : '';
    this.tab.classList.toggle('unread', state.unread > 0);
    this.tab.title = state.unread ? t('{n} new', { n: state.unread }) : t('Chat with everyone in this session');
    this.box.disabled = state.status === 'HostWithoutChat';
    this.box.placeholder = key ? t('Message ({key})', { key }) : t('Message');
    this.muteButton.classList.toggle('on', !this.members.hidden);
    this.drawLines(state);
    this.drawMembers(state);
    this.drawNote();
  }

  private drawLines(state: ChatState): void {
    const atEnd = this.list.scrollTop + this.list.clientHeight >= this.list.scrollHeight - 4;
    const { lines } = this.log, before = this.drawn.size, there = new Set(lines.map((l) => l.id));
    for (const [id, el] of this.drawn) if (!there.has(id)) { el.remove(); this.drawn.delete(id); }
    lines.forEach((line, n) => {
      let el = this.drawn.get(line.id);
      if (!el) { el = this.drawLine(line); this.drawn.set(line.id, el); }
      el.classList.toggle('more', !heads(lines[n - 1], line));
      el.classList.toggle('sending', state.sending.includes(line.id));
      el.classList.toggle('lost', state.lost.includes(line.id));
    });
    if (atEnd || !before) this.list.scrollTop = this.list.scrollHeight;
  }

  private drawLine(line: ChatLine): HTMLElement {
    const el = make('div', this.list, line.own ? 'line own' : 'line'), head = make('div', el, 'head');
    make('b', head, '', called(line));
    make('time', head, '', new Date(line.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    make('span', el, 'text', line.text);
    make('em', el, '', t(' (not delivered)'));
    return el;
  }

  private drawMembers(state: ChatState): void {
    const now = JSON.stringify(state.others);
    if (now === this.shownMembers) return;
    this.shownMembers = now;
    this.members.replaceChildren();
    if (!state.others.length) make('p', this.members, '', t('Nobody else is here.'));
    for (const other of state.others) {
      const label = make('label', this.members), check = make('input', label);
      check.type = 'checkbox';
      check.checked = other.muted;
      check.addEventListener('change', () => { this.sim()?.chatMute(other.id, check.checked); void this.ask(); });
      make('span', label, '', t('Mute {name}', { name: called(other) }));
    }
  }

  private drawNote(): void {
    const { text, warn } = hint(this.log.state ?? NOBODY, this.box.value.length, this.refused);
    if (this.note.textContent !== text) this.note.textContent = text;
    this.note.classList.toggle('warn', warn);
  }
}
