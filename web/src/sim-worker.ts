// The sim off the page's drawing thread (sim.ts WorkerSim).
/// <reference lib="webworker" />
import { startRuntime, type SimReply, type SimRequest } from './sim-host';

// Started at the top level: created inside a message handler, the runtime never finishes starting.
const host = startRuntime();
const post = (m: SimReply) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);
// The most the sim takes in one Frame.
const LONGEST = 0.1;

self.addEventListener('message', (e: MessageEvent<SimRequest>) => {
  const m = e.data;
  host.then((h) => {
    if (!('frame' in m)) { post({ id: m.id, result: (h[m.name] as (...a: unknown[]) => unknown)(...m.args) }); return; }
    const { dt, moveX, moveZ, facing } = m.frame, frames: string[] = [], began = performance.now();
    let left = dt;
    do { frames.push(h.Frame(Math.min(LONGEST, left), moveX, moveZ, facing)); left -= LONGEST; } while (left > 1e-6);
    post({ id: m.id, frames, step: performance.now() - began });
  }).catch((err: unknown) => post({ id: m.id, error: String((err as Error)?.message ?? err) }));
});
