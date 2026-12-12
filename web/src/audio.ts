import { objectUrl } from './assets';
import type { Snapshot } from './types';

interface Track { File: string; Volume: number; }

// The scenario music tools/Extract converted (assets/bgm), following the sim's BGM calls.
export class Music {
  private manifest: Record<string, Track> = {};
  private readonly audio = new Audio();
  private key = '';
  // Muted until the player turns it up; the older key kept 0.5 for everyone.
  volume = Number(localStorage.getItem('fsw.musicVolume') ?? '0');

  // Browsers refuse to start audio before the page's first click or key press.
  private blocked = false;

  constructor() {
    this.audio.loop = true;
    const unblock = () => { this.blocked = false; };
    window.addEventListener('pointerdown', unblock);
    window.addEventListener('keydown', unblock);
  }

  private play(): void {
    void this.audio.play().catch(() => { this.blocked = true; });
  }

  async load(): Promise<void> {
    try {
      const r = await fetch(`${import.meta.env.BASE_URL}assets/bgm/manifest.json`);
      if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) this.manifest = await r.json();
    } catch { /* no music extracted */ }
  }

  setVolume(v: number): void {
    this.volume = v;
    localStorage.setItem('fsw.musicVolume', String(v));
    this.applyVolume();
  }

  private applyVolume(): void {
    const track = this.manifest[this.key.split(':')[0]];
    this.audio.volume = Math.min(1, this.volume * (track?.Volume ?? 1));
  }

  update(snap: Snapshot): void {
    const bgm = snap.bgm;
    const track = bgm && bgm.track > 1 ? this.manifest[bgm.track] : undefined;
    const key = track ? `${bgm!.track}:${bgm!.plays}` : '';
    if (key !== this.key) {
      this.key = key;
      if (!track) { this.audio.pause(); return; }
      const offset = bgm!.offset;
      void objectUrl(`${import.meta.env.BASE_URL}assets/bgm/${track.File}`).then((src) => {
        if (this.key !== key || !src) return;
        this.audio.src = src;
        this.audio.currentTime = offset;
        this.applyVolume();
        this.play();
      });
    }
    if (!track) return;
    if (snap.paused && !this.audio.paused) this.audio.pause();
    else if (!snap.paused && this.audio.paused && !this.blocked) this.play();
  }

  stop(): void { this.key = ''; this.audio.pause(); }
}
