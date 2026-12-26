// The visitor's game folder. Every browser can hand its files over for as long as the page is open. Chrome and Edge
// can also remember the folder itself, but not under Program Files, ~/.local/share or macOS's Library: they refuse
// those as system folders (Chromium, chrome_file_system_access_permission_context.cc).
import type { GameFile } from './extract-types';
import { getMeta, setMeta } from './store';

export interface GameFolder { files: GameFile[]; version: string }

interface Handle extends FileSystemDirectoryHandle {
  queryPermission(o: { mode: 'read' }): Promise<PermissionState>;
  requestPermission(o: { mode: 'read' }): Promise<PermissionState>;
}
type Picker = (o: { id: string; mode: 'read' }) => Promise<Handle>;
const picker = (): Picker | undefined => (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker?.bind(window);

export const canRemember = (): boolean => !!picker();

// Chosen since the page was opened.
let open: GameFolder | null = null;
export const openFolder = (): GameFolder | null => open;
export const closeFolder = (): void => { open = null; };

async function folder(files: GameFile[], versions: File[]): Promise<GameFolder | null> {
  if (!files.some((f) => /\.index2?$/.test(f.path))) return null;
  // The newest of the game's and its expansions' version files, as tools/Extract reads them.
  const version = (await Promise.all(versions.map((f) => f.text()))).map((t) => t.trim()).sort().at(-1) ?? '';
  return open = { files, version };
}

// From a folder input: the install, its game folder or sqpack itself.
export function fromInput(picked: FileList): Promise<GameFolder | null> {
  const files: GameFile[] = [], versions: File[] = [];
  for (const file of Array.from(picked)) {
    const parts = file.webkitRelativePath.split('/'), at = parts.indexOf('sqpack');
    if (file.name.endsWith('.ver') && (at >= 0 || file.name === 'ffxivgame.ver')) versions.push(file);
    if (at >= 0 && at < parts.length - 1) files.push({ path: `sqpack/${parts.slice(at + 1).join('/')}`, file });
  }
  return folder(files, versions);
}

async function fromHandle(top: FileSystemDirectoryHandle): Promise<GameFolder | null> {
  const files: GameFile[] = [], versions: File[] = [];
  const child = (dir: FileSystemDirectoryHandle, name: string) => dir.getDirectoryHandle(name).catch(() => null);
  const game = await child(top, 'game') ?? top, sqpack = top.name === 'sqpack' ? top : await child(game, 'sqpack');
  if (!sqpack) return null;
  await game.getFileHandle('ffxivgame.ver').then((h) => h.getFile()).then((f) => versions.push(f)).catch(() => {});
  const walk = async (dir: FileSystemDirectoryHandle, at: string): Promise<void> => {
    for await (const e of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
      if (e.kind === 'directory') { await walk(e as FileSystemDirectoryHandle, `${at}${e.name}/`); continue; }
      const file = await (e as FileSystemFileHandle).getFile();
      if (e.name.endsWith('.ver')) versions.push(file);
      files.push({ path: `sqpack/${at}${e.name}`, file });
    }
  };
  await walk(sqpack, '');
  return folder(files, versions);
}

export const remembered = async (): Promise<boolean> => !!(await getMeta<Handle>('folder'));

// The remembered folder. Unless `ask`, only if the browser lets the page read it without a question.
export async function fromMemory(ask: boolean): Promise<GameFolder | null> {
  try {
    const handle = await getMeta<Handle>('folder');
    if (!handle?.queryPermission) return null;
    if (await handle.queryPermission({ mode: 'read' }) !== 'granted' && (!ask || await handle.requestPermission({ mode: 'read' }) !== 'granted')) return null;
    return await fromHandle(handle);
  } catch (e) { console.warn('the remembered folder is gone', e); return null; }
}

// 'refused' when the visitor gave up, which is also all the page hears when the browser won't open that folder.
export async function pickAndRemember(): Promise<GameFolder | null | 'refused'> {
  let handle: Handle;
  try { handle = await picker()!({ id: 'game', mode: 'read' }); } catch { return 'refused'; }
  const found = await fromHandle(handle);
  if (found) await setMeta('folder', handle).catch(() => {});
  return found;
}
