// The browser half of the sim's relay link (sim Host/WebRelay.cs): WebSockets the .NET side opens
// by id, with every frame and close handed back to it.
interface RelayCallbacks {
  Received(id: number, data: Uint8Array, binary: boolean): void;
  Closed(id: number, code: number, reason: string): void;
}

const sockets = new Map<number, WebSocket>();
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function relayImports(callbacks: () => RelayCallbacks) {
  return {
    open(id: number, url: string, protocols: string[]): void {
      let ws: WebSocket;
      try { ws = new WebSocket(url, protocols); } catch (e) {
        queueMicrotask(() => callbacks().Closed(id, 1006, String(e)));
        return;
      }
      ws.binaryType = 'arraybuffer';
      ws.onmessage = (e) => {
        if (typeof e.data === 'string') callbacks().Received(id, encoder.encode(e.data), false);
        else callbacks().Received(id, new Uint8Array(e.data as ArrayBuffer), true);
      };
      ws.onclose = (e) => { sockets.delete(id); callbacks().Closed(id, e.code, e.reason); };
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
