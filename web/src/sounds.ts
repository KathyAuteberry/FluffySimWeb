import { objectUrl } from './assets';

interface Entry { File: string; Volume: number }

// The sounds that action timelines start (assets/sounds), through Web Audio.
export class Sounds {
  private manifest: Record<string, Entry> = {};
  private context: AudioContext | null = null;
  private out: GainNode | null = null;
  private readonly decoded = new Map<string, Promise<AudioBuffer | null>>();
  private readonly last = new Map<string, number>();
  // How many were started, for tests.
  started = 0;
  // Silent until turned up, like the music.
  volume = Number(localStorage.getItem('fsw.soundVolume') ?? '0');

  constructor() {
    // Browsers refuse to start audio before the page's first click or key press.
    const wake = () => { if (this.volume > 0) this.open(); };
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', wake);
  }

  async load(): Promise<void> {
    try {
      const r = await fetch(`${import.meta.env.BASE_URL}assets/sounds/manifest.json`);
      if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) this.manifest = await r.json();
    } catch { /* extracted before sounds were */ }
  }

  setVolume(v: number): void {
    this.volume = v;
    localStorage.setItem('fsw.soundVolume', String(v));
    if (v > 0) this.open();
    if (this.out) this.out.gain.value = v;
  }

  setPaused(paused: boolean): void {
    if (!this.context) return;
    if (paused && this.context.state === 'running') void this.context.suspend();
    else if (!paused && this.context.state === 'suspended' && navigator.userActivation?.hasBeenActive) void this.context.resume();
  }

  private open(): void {
    if (this.context) return;
    this.context = new AudioContext();
    this.out = this.context.createGain();
    this.out.gain.value = this.volume;
    // Eight blasts at once would clip.
    const limit = this.context.createDynamicsCompressor();
    this.out.connect(limit).connect(this.context.destination);
  }

  // `far` is the distance to the listener in metres.
  play(path: string, far: number): void {
    const entry = this.manifest[path], context = this.context;
    if (!entry || !context || !this.out || this.volume <= 0 || context.state !== 'running') return;
    // One blast on eight targets is one sound.
    if (context.currentTime - (this.last.get(path) ?? -1) < 0.05) return;
    this.last.set(path, context.currentTime);
    const asked = context.currentTime;
    void this.buffer(path, entry).then((buffer) => {
      // Still loading when its moment had passed.
      if (!buffer || context.currentTime - asked > 0.3) return;
      const source = context.createBufferSource(), gain = context.createGain();
      source.buffer = buffer;
      // UNVERIFIED: full strength within 15 m, then fading with distance; the file's own range is not read.
      gain.gain.value = entry.Volume * Math.min(1, 15 / Math.max(far, 1));
      source.connect(gain).connect(this.out!);
      source.start();
      this.started++;
    });
  }

  private buffer(path: string, entry: Entry): Promise<AudioBuffer | null> {
    let p = this.decoded.get(path);
    if (!p) {
      p = this.decode(entry.File).catch(() => null);
      this.decoded.set(path, p);
    }
    return p;
  }

  private async decode(file: string): Promise<AudioBuffer | null> {
    const url = await objectUrl(`${import.meta.env.BASE_URL}assets/sounds/${file}`);
    const r = url ? await fetch(url) : null;
    if (!r?.ok) return null;
    const bytes = await r.arrayBuffer();
    if (!file.endsWith('.wav')) return this.context!.decodeAudioData(bytes);
    const { rate, channels } = unpackAdpcm(bytes);
    const buffer = this.context!.createBuffer(channels.length, channels[0].length, rate);
    channels.forEach((c, i) => buffer.copyToChannel(c, i));
    return buffer;
  }
}

const STEPS = [230, 230, 230, 230, 307, 409, 512, 614, 768, 614, 512, 409, 307, 230, 230, 230];

// A Microsoft ADPCM .wav to samples; browsers don't play it themselves.
export function unpackAdpcm(bytes: ArrayBuffer): { rate: number; channels: Float32Array<ArrayBuffer>[] } {
  const d = new DataView(bytes);
  let at = 12, format = 0, data = 0, size = 0;
  while (at + 8 <= d.byteLength) {
    const name = d.getUint32(at), length = d.getUint32(at + 4, true);
    if (name === 0x666d7420) format = at + 8;
    if (name === 0x64617461) { data = at + 8; size = Math.min(length, d.byteLength - data); }
    at += 8 + length;
  }
  if (!format || !data || d.getUint16(format, true) !== 2) throw new Error('not Microsoft ADPCM');
  const count = d.getUint16(format + 2, true), rate = d.getUint32(format + 4, true), block = d.getUint16(format + 12, true);
  const perBlock = d.getUint16(format + 18, true), sets = d.getUint16(format + 20, true);
  const first = Array.from({ length: sets }, (_, i) => d.getInt16(format + 22 + i * 4, true)), second = Array.from({ length: sets }, (_, i) => d.getInt16(format + 24 + i * 4, true));
  const blocks = Math.floor(size / block);
  const channels = Array.from({ length: count }, () => new Float32Array(blocks * perBlock));
  const c1 = new Array(count), c2 = new Array(count), delta = new Array(count), s1 = new Array(count), s2 = new Array(count);
  for (let b = 0; b < blocks; b++) {
    let p = data + b * block, n = b * perBlock;
    for (let c = 0; c < count; c++) { const set = d.getUint8(p++); c1[c] = first[set] ?? 256; c2[c] = second[set] ?? 0; }
    for (let c = 0; c < count; c++, p += 2) delta[c] = d.getInt16(p, true);
    for (let c = 0; c < count; c++, p += 2) s1[c] = d.getInt16(p, true);
    for (let c = 0; c < count; c++, p += 2) s2[c] = d.getInt16(p, true);
    for (let c = 0; c < count; c++) { channels[c][n] = s2[c] / 32768; channels[c][n + 1] = s1[c] / 32768; }
    n += 2;
    const end = data + (b + 1) * block, last = (b + 1) * perBlock;
    for (let c = 0; p < end; p++) {
      const pair = d.getUint8(p);
      for (const nibble of [pair >> 4, pair & 15]) {
        if (n >= last) break;
        const guess = (s1[c] * c1[c] + s2[c] * c2[c]) >> 8;
        const value = Math.max(-32768, Math.min(32767, guess + (nibble > 7 ? nibble - 16 : nibble) * delta[c]));
        channels[c][n] = value / 32768;
        s2[c] = s1[c]; s1[c] = value;
        delta[c] = Math.max(16, (STEPS[nibble] * delta[c]) >> 8);
        if (++c === count) { c = 0; n++; }
      }
    }
  }
  return { rate, channels };
}
