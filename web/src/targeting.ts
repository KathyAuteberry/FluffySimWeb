import * as THREE from 'three';
import type { Actor } from './types';
import { esc } from './escape';
import { actionName, npcName } from './names';
import { ROLE_SHORT } from './roles';

// The player's target: a click on a character picks it, Tab cycles the enemies, Esc lets go.
// Shown as a ring under the target, a target bar with its HP and cast, and an enemy list.
export class Targeting {
  id: number | null = null;
  private actors: Actor[] = [];
  private readonly ring: THREE.Mesh;
  private readonly bar = document.getElementById('target-bar')!;
  private readonly list = document.getElementById('enemy-list')!;
  private down: { x: number; y: number } | null = null;

  constructor(canvas: HTMLElement, overlay: HTMLElement, private readonly camera: THREE.Camera, scene: THREE.Scene, private readonly hides: (a: Actor) => boolean) {
    this.ring = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.4).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: ringTexture(), color: 0xff5050, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.ring.renderOrder = 5;
    this.ring.visible = false;
    scene.add(this.ring);
    canvas.addEventListener('pointerdown', (e) => { this.down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null; });
    canvas.addEventListener('pointerup', (e) => {
      if (!this.down || e.button !== 0 || Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 5) return;
      this.id = this.pick(e.clientX, e.clientY, canvas.getBoundingClientRect())?.id ?? null;
    });
    overlay.addEventListener('click', (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('.nameplate.targetable')?.dataset.id;
      if (id) this.id = Number(id);
    });
    this.list.addEventListener('click', (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id;
      if (id) this.id = Number(id);
    });
  }

  // Enemies the player can target: hostile, targetable and shown. Friendly NPCs the sim marks
  // targetable (the CT crystal) aren't offered: retail doesn't let you target them.
  private enemies(): Actor[] {
    return this.actors.filter((a) => !a.role && !a.player && a.hostile && a.targetable && !this.hides(a) && a.hp > 0);
  }

  private candidates(): Actor[] {
    return [...this.enemies(), ...this.actors.filter((a) => (a.role || a.player) && !this.hides(a))];
  }

  cycle(): void {
    const enemies = this.enemies();
    if (!enemies.length) return;
    const i = enemies.findIndex((a) => a.id === this.id);
    this.id = enemies[(i + 1) % enemies.length].id;
  }

  clear(): boolean {
    if (this.id === null) return false;
    this.id = null;
    return true;
  }

  // The character whose body, from feet to head, passes closest to the click.
  private pick(x: number, y: number, rect: DOMRect): Actor | null {
    const project = (v: THREE.Vector3) => {
      v.project(this.camera);
      return { x: rect.left + (v.x + 1) * rect.width / 2, y: rect.top + (1 - v.y) * rect.height / 2, behind: v.z > 1 };
    };
    let best: Actor | null = null, bestScore = Infinity;
    for (const a of this.candidates()) {
      const height = a.role || a.player ? 1.6 : Math.max(2, a.radius * 1.2);
      const feet = project(new THREE.Vector3(a.x, a.y, a.z));
      const head = project(new THREE.Vector3(a.x, a.y + height, a.z));
      if (feet.behind || head.behind) continue;
      const width = Math.max(12, Math.abs(head.y - feet.y) * (a.role || a.player ? 0.25 : 0.4));
      const d = distanceToSegment(x, y, feet, head);
      if (d < width && d < bestScore) { best = a; bestScore = d; }
    }
    return best;
  }

  update(actors: Actor[]): void {
    this.actors = actors;
    let target = this.id === null ? undefined : actors.find((a) => a.id === this.id);
    if (target && (this.hides(target) || (!target.role && !target.player && !target.targetable))) { this.id = null; target = undefined; }
    this.ring.visible = !!target;
    if (target) {
      const r = target.role || target.player ? 0.6 : Math.max(0.8, target.radius);
      this.ring.position.set(target.x, target.y + 0.04, target.z);
      this.ring.scale.setScalar(r);
      this.ring.rotation.y = target.rot;
      (this.ring.material as THREE.MeshBasicMaterial).color.set(target.hostile ? 0xff4a3a : 0x60c0ff);
    }
    this.renderBar(target);
    this.renderList();
  }

  private renderBar(t: Actor | undefined): void {
    let html = '';
    if (t) {
      const pct = t.maxHp > 0 ? (100 * t.hp) / t.maxHp : 0;
      const name = t.role ? `${ROLE_SHORT[t.role] ?? t.role} · ${t.name}` : npcName(t.displayName || t.name);
      const cast = t.cast?.name ? `<div class="cast"><div class="bar"><div style="width:${(100 * t.cast.current) / Math.max(0.01, t.cast.bar ?? t.cast.total)}%"></div></div>
        <span>${esc(actionName(t.cast.action, t.cast.name))}</span><span>${Math.max(0, (t.cast.bar ?? t.cast.total) - t.cast.current).toFixed(1)}</span></div>` : '';
      html = `<div class="name ${t.hostile ? 'hostile' : ''}">${esc(name)}</div>
        <div class="hp"><div style="width:${pct}%"></div><span>${pct.toFixed(1)}%</span></div>${cast}`;
    }
    if (this.bar.innerHTML !== html) this.bar.innerHTML = html;
    this.bar.style.display = html ? '' : 'none';
  }

  private renderList(): void {
    const html = this.enemies().map((a) => {
      const pct = a.maxHp > 0 ? (100 * a.hp) / a.maxHp : 0;
      const cast = a.cast?.name ? `<div class="cast"><span>${esc(actionName(a.cast.action, a.cast.name))}</span>
        <div class="bar"><div style="width:${(100 * a.cast.current) / Math.max(0.01, a.cast.bar ?? a.cast.total)}%"></div></div></div>` : '';
      return `<div class="enemy ${a.id === this.id ? 'targeted' : ''}" data-id="${a.id}">
        <span>${esc(npcName(a.displayName || a.name))}</span><div class="hp"><div style="width:${pct}%"></div></div>${cast}</div>`;
    }).join('');
    if (this.list.innerHTML !== html) this.list.innerHTML = html;
    this.list.style.display = html ? '' : 'none';
  }
}

function distanceToSegment(px: number, py: number, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = dx || dy ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

// The game's target circle: a glowing band with an arrow at the target's front, drawn white and
// tinted by the material colour. The canvas's bottom edge lies toward +Z, the facing at rotation 0.
function ringTexture(): THREE.Texture {
  const size = 256, c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!, mid = size / 2, r = size / 2.4;
  const glow = g.createRadialGradient(mid, mid, r * 0.7, mid, mid, r * 1.15);
  glow.addColorStop(0, 'rgba(255,255,255,0)');
  glow.addColorStop(0.55, 'rgba(255,255,255,0.55)');
  glow.addColorStop(0.62, 'rgba(255,255,255,1)');
  glow.addColorStop(0.7, 'rgba(255,255,255,0.35)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, size, size);
  g.fillStyle = '#fff';
  g.save();
  g.translate(mid, mid + r * 1.08);
  g.beginPath(); g.moveTo(0, 18); g.lineTo(-16, -6); g.lineTo(0, 2); g.lineTo(16, -6); g.closePath(); g.fill();
  g.restore();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
