import { OWN_FILES_ONLY } from './assets';
import { ASSET_CACHE, EXTRACT_STAMP, extractorBuild, type ExtractMessage, type ExtractRequest, type GameFile } from './extract-types';

// Assets extracted in the browser live in Cache Storage; a service worker serves them as /assets/….
// Whether the service worker now serves the page's asset requests.
export async function registerAssetWorker(): Promise<boolean> {
  if (!('serviceWorker' in navigator)) return false;
  try {
    await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}asset-sw.js${OWN_FILES_ONLY ? '?own' : ''}`);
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

// Whether the extraction in this browser came from an older extractor than the page now ships:
// its output (which files, which manifest fields) changes with the extractor, and the service
// worker would otherwise keep serving the old files ahead of anything newer.
export async function extractedIsStale(): Promise<boolean> {
  if (!('caches' in self)) return false;
  const stamp = await (await caches.open(ASSET_CACHE)).match(new URL(`${import.meta.env.BASE_URL}${EXTRACT_STAMP}`, location.origin).href);
  if (!stamp) return (await extractedCount()) > 0;
  const current = await extractorBuild(location.origin + import.meta.env.BASE_URL);
  return !!current && current !== (await stamp.text()).trim();
}

export type ExtractionState = 'ready' | 'none' | 'unfinished' | 'old' | 'insecure' | 'unsupported';

// Whether this browser holds a whole extraction. The stamp is written last, so one that was cut
// short, or ran out of space, has none.
export async function extractionState(): Promise<ExtractionState> {
  if (!isSecureContext || !('caches' in self)) return 'insecure';
  if (!('webkitdirectory' in document.createElement('input'))) return 'unsupported';
  const stamp = await (await caches.open(ASSET_CACHE)).match(new URL(`${import.meta.env.BASE_URL}${EXTRACT_STAMP}`, location.origin).href);
  if (!stamp) return (await extractedCount()) ? 'unfinished' : 'none';
  return await extractedIsStale() ? 'old' : 'ready';
}

// Lets a button pick the game folder and extract from it, telling how it goes.
export function extractButton(button: HTMLButtonElement, status: HTMLElement, done: () => void): void {
  const input = Object.assign(document.createElement('input'), { type: 'file', webkitdirectory: true, hidden: true });
  button.after(input);
  button.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    const files = input.files ? sqpackFiles(input.files) : [];
    if (!files.length) { status.textContent = 'No sqpack folder in what you picked.'; return; }
    button.disabled = true;
    status.textContent = `Extracting from ${files.length} game files…`;
    // Asks the browser not to throw the files away when the disk runs low.
    void navigator.storage?.persist?.();
    extract(files, '', (m) => {
      if (m.kind === 'log') { status.textContent = m.line; console.log(m.line); }
      else if (m.kind === 'progress') status.textContent = `Stored ${m.stored} files…`;
      else {
        button.disabled = false;
        status.textContent = m.error ? `Extraction failed: ${m.error.split('\n')[0]}` : `Done: ${m.stored} files. Reload to use them.`;
        if (m.error) console.error(m.error); else done();
      }
    });
  });
}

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
