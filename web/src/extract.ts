import { ASSET_CACHE, type ExtractMessage, type ExtractRequest, type GameFile } from './extract-types';

// Assets extracted in the browser live in Cache Storage; a service worker serves them as /assets/….
// Whether the service worker now serves the page's asset requests.
export async function registerAssetWorker(): Promise<boolean> {
  if (!('serviceWorker' in navigator)) return false;
  try {
    await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}asset-sw.js`);
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise<void>((resolve) => { navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }); setTimeout(resolve, 2000); });
    return !!navigator.serviceWorker.controller;
  } catch (e) { console.warn('asset service worker unavailable', e); return false; }
}

export async function extractedCount(): Promise<number> {
  return 'caches' in self ? (await (await caches.open(ASSET_CACHE)).keys()).length : 0;
}

export async function clearExtracted(): Promise<void> { await caches.delete(ASSET_CACHE); }

// The picked folder may be the game's install, its game folder or sqpack itself: every file under
// a sqpack folder is kept, keyed by its path below it.
export function sqpackFiles(picked: FileList): GameFile[] {
  const files: ExtractRequest['files'] = [];
  for (const file of Array.from(picked)) {
    const parts = file.webkitRelativePath.split('/');
    const at = parts.indexOf('sqpack');
    if (at >= 0 && at < parts.length - 1) files.push({ path: `sqpack/${parts.slice(at + 1).join('/')}`, file });
  }
  return files;
}

export function extract(files: GameFile[], filter: string, onMessage: (m: ExtractMessage) => void): void {
  const worker = new Worker(new URL('./extract-worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<ExtractMessage>) => {
    onMessage(e.data);
    if (e.data.kind === 'done') worker.terminate();
  };
  worker.onerror = (e) => { onMessage({ kind: 'done', error: e.message, stored: 0 }); worker.terminate(); };
  worker.postMessage({ files, filter } satisfies ExtractRequest);
}
