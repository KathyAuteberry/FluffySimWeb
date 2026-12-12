import type * as THREE from 'three';

interface Sample { interval: number; step: number; tick: number; snapshot: number; parse: number; update: number; render: number; bytes: number }

// Frame-rate and per-stage cost readout, toggled with F3 (on by default with ?perf).
// Everything here runs in the page: "sim" is the FluffySim .NET code compiled to WebAssembly.
export class PerfOverlay {
  private readonly samples: Sample[] = [];
  private readonly element: HTMLDivElement;
  private shownAt = 0;
  visible: boolean;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.element = document.createElement('div');
    this.element.id = 'perf';
    document.body.appendChild(this.element);
    this.visible = new URLSearchParams(location.search).has('perf');
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'F3') return;
      this.visible = !this.visible;
      e.preventDefault();
    });
  }

  record(sample: Sample, now: number): void {
    this.samples.push(sample);
    if (this.samples.length > 240) this.samples.shift();
    this.element.style.display = this.visible ? '' : 'none';
    if (!this.visible || now - this.shownAt < 250) return;
    this.shownAt = now;
    this.element.textContent = this.text();
  }

  summary(): Record<string, number> {
    const s = this.samples.slice(-120);
    const intervals = s.map((x) => x.interval).sort((a, b) => a - b);
    const avg = (f: (x: Sample) => number) => s.reduce((a, x) => a + f(x), 0) / Math.max(1, s.length);
    const max = (f: (x: Sample) => number) => s.reduce((a, x) => Math.max(a, f(x)), 0);
    const mean = avg((x) => x.interval);
    return {
      fps: mean > 0 ? 1000 / mean : 0,
      intervalP95: intervals[Math.floor(intervals.length * 0.95)] ?? 0,
      intervalMax: intervals[intervals.length - 1] ?? 0,
      step: avg((x) => x.step), stepMax: max((x) => x.step), tick: avg((x) => x.tick), snapshot: avg((x) => x.snapshot),
      parse: avg((x) => x.parse), update: avg((x) => x.update),
      render: avg((x) => x.render), renderMax: max((x) => x.render),
      kb: avg((x) => x.bytes) / 1024,
      calls: this.renderer.info.render.calls, triangles: this.renderer.info.render.triangles,
    };
  }

  private text(): string {
    const m = this.summary();
    const f = (n: number) => n.toFixed(2).padStart(6);
    return [
      `${m.fps.toFixed(0)} fps   frame p95 ${m.intervalP95.toFixed(1)} ms, max ${m.intervalMax.toFixed(1)} ms`,
      `sim step ${f(m.step)} ms (max ${m.stepMax.toFixed(1)}): FluffySim tick ${m.tick.toFixed(2)}, snapshot ${m.snapshot.toFixed(2)}`,
      `parse    ${f(m.parse)} ms, ${m.kb.toFixed(1)} KB`,
      `scene    ${f(m.update)} ms`,
      `render   ${f(m.render)} ms (max ${m.renderMax.toFixed(1)})`,
      `${m.calls} draw calls, ${(m.triangles / 1000).toFixed(0)}k triangles`,
    ].join('\n');
  }
}
