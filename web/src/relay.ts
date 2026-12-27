// The browser half of the sim's relay link (sim Host/WebRelay.cs): WebSockets the .NET side opens
// by id, with every frame and close handed back to it.
interface RelayCallbacks {
  Received(id: number, data: Uint8Array, binary: boolean): void;
  Closed(id: number, code: number, reason: string): void;
}

type Brotli = Awaited<typeof import('brotli-dec-wasm').default>;

const sockets = new Map<number, WebSocket>();
const encoder = new TextEncoder();
const decoder = new TextDecoder();

// RelayWire's envelope: [0] from host, [1..4] connection, [5..20] sender, [21] Brotli flag.
const PREFIX_BYTES = 22;
const MAX_HOST_BYTES = 8 * 1024 * 1024;
const MAX_PEER_BYTES = 64 * 1024;

let brotli: Promise<Brotli> | undefined;
const loadBrotli = () => (brotli ??= import('brotli-dec-wasm').then(m => m.default));

// The browser build of .NET has no Brotli, and in-game senders compress, so frames are inflated
// here and handed on with the flag cleared. Streamed with a cap, as RelayWire.Decode does, so a
// small frame can't inflate without bound.
export function inflate(b: Brotli, frame: Uint8Array): Uint8Array | null {
  const max = frame[0] === 1 ? MAX_HOST_BYTES : MAX_PEER_BYTES;
  const stream = new b.DecompressStream();
  const parts: Uint8Array[] = [];
  let input = frame.subarray(PREFIX_BYTES), size = 0;
  try {
    for (;;) {
      const result = stream.decompress(input, 64 * 1024);
      parts.push(result.buf);
      size += result.buf.length;
      if (size > max) throw new Error('message too large');
      input = input.subarray(result.input_offset);
      if (result.code === b.BrotliStreamResultCode.ResultSuccess) break;
      if (result.code === b.BrotliStreamResultCode.NeedsMoreInput) throw new Error('truncated');
    }
  } catch (e) {
    console.warn('[relay] Dropped a compressed message:', e);
    return null;
  } finally {
    stream.free();
  }
  const out = new Uint8Array(PREFIX_BYTES + size);
  out.set(frame.subarray(0, PREFIX_BYTES));
  out[21] = 0;
  let at = PREFIX_BYTES;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// A browser tells a page only that its connection failed, not why. A relay also answers plain
// requests (/info): one that does but takes no connection has turned this page away.
async function whyNot(url: string): Promise<string> {
  const { protocol, host } = new URL(url), here = self.location.origin;
  if (self.location.protocol === 'https:' && protocol === 'ws:' && !/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host))
    return `This page can only use encrypted relays, and ${host} is given as an unencrypted one (ws://).`;
  try {
    await fetch(`${protocol === 'wss:' ? 'https' : 'http'}://${host}/info`, { mode: 'no-cors', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(5000) });
  } catch {
    return `Couldn’t reach ${host}. Is the address right, and is the relay running?`;
  }
  return `${host} is running but didn’t let this page in. Most likely its owner hasn’t allowed this page’s address yet (${here}).`;
}

export function relayImports(callbacks: () => RelayCallbacks) {
  return {
    open(id: number, url: string, protocols: string[]): void {
      let ws: WebSocket;
      try { ws = new WebSocket(url, protocols); } catch {
        void whyNot(url).catch(() => 'That relay address can’t be used.').then((why) => callbacks().Closed(id, 1006, why));
        return;
      }
      ws.binaryType = 'arraybuffer';
      const ready = loadBrotli();
      // Frames go through one chain so a compressed one waiting on the decoder isn't overtaken.
      let queue: Promise<unknown> = Promise.resolve();
      const later = (step: () => unknown) => {
        queue = queue.then(step).catch(err => console.error('[relay]', err));
      };
      ws.onmessage = (e) => {
        if (typeof e.data === 'string') {
          const text = encoder.encode(e.data);
          later(() => callbacks().Received(id, text, false));
          return;
        }
        const frame = new Uint8Array(e.data as ArrayBuffer);
        if (frame.length <= PREFIX_BYTES || frame[21] !== 1) {
          later(() => callbacks().Received(id, frame, true));
          return;
        }
        later(async () => {
          const plain = inflate(await ready, frame);
          if (plain) callbacks().Received(id, plain, true);
        });
      };
      let opened = false;
      ws.onopen = () => { opened = true; };
      ws.onclose = (e) => {
        sockets.delete(id);
        later(async () => callbacks().Closed(id, e.code, e.reason || (opened || e.code !== 1006 ? '' : await whyNot(url))));
      };
      sockets.set(id, ws);
    },
    send(id: number, data: ArrayLike<number>, binary: boolean): boolean {
      const ws = sockets.get(id);
      if (!ws || ws.readyState !== WebSocket.OPEN) return false;
      const bytes = new Uint8Array(data);
      ws.send(binary ? bytes : decoder.decode(bytes));
      return true;
    },
    close(id: number): void {
      const ws = sockets.get(id);
      sockets.delete(id);
      ws?.close(1000);
    },
  };
}
