// Runs the asset extractor (tools/ExtractWeb, .NET wasm) over the player's own game install.
// The picked sqpack files are mounted read-only: each read is a synchronous slice of the File,
// so the multi-gigabyte archives are never loaded whole. Items are made one at a time; what each one's
// files are is stored in the page's cache, and its record follows once they all are.
/// <reference lib="webworker" />

import type { ExtractMessage, ExtractRequest, GameFile } from './extract-types';
import { UNREADABLE } from './extract-types';
import { essential, kind, type Kept } from './plan';
import { ASSET_CACHE, LISTS, RUN_LOCK, assetUrlOf, forget, json, keep } from './store';

const post = (m: ExtractMessage) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

const origin = new URL(import.meta.env.BASE_URL, self.location.origin).href;
const request = new Promise<ExtractRequest>((resolve) => self.addEventListener('message', (e) => resolve((e as MessageEvent<ExtractRequest>).data), { once: true }));
const NO_MEMORY = /out ?of ?memory|NotEnoughMemory/i;
// A picture that can't be made is only a line of the extractor's on the console. The runtime takes console.error when it starts.
let short = false;
const shout = console.error.bind(console);
console.error = (...what: unknown[]) => { short ||= NO_MEMORY.test(what.join(' ')); shout(...what); };
// The runtime has to start at the worker's top level: created from inside a message handler, it
// never finishes starting.
const runtime = (async () => {
  const importStatic = new Function('url', 'return import(url)') as (url: string) => Promise<{ dotnet: any }>;
  const { dotnet } = await importStatic(`${origin}extract/_framework/dotnet.js`);
  return dotnet.create();
})();

const failed: string[] = [];
run().then(({ error = '', rest }) => post({ kind: 'done', error, failed, rest }), (err: unknown) => post({
  kind: 'done', error: said(err), full: (err as Error)?.name === 'QuotaExceededError', failed,
}));

function said(err: unknown): string {
  const e = err as { stack?: string; message?: string; name?: string; errno?: number } | null;
  return e?.stack || e?.message || (e?.errno !== undefined ? `${e.name ?? 'file error'} ${e.errno}` : String(err));
}

// WebAssembly memory only ever grows, and ends at 2 GB. One big arena takes 800 MB, so a worker past this hands the rest to a fresh one.
const ENOUGH = 7e8;

async function run(): Promise<{ error?: string; rest?: number }> {
  const job = await request;
  post({ kind: 'log', line: 'Starting the extractor…' });
  const rt = await runtime;
  rt.setModuleImports('extract', { log: (line: string) => console.debug(line) });
  const FS = rt.Module.FS;
  FS.mkdir('/game');
  FS.mount(readOnlyFiles(FS), { files: job.files }, '/game');
  await rt.runMain();
  const { ExtractWeb } = await rt.getAssemblyExports('FluffySim.Web.Extract');
  const error: string = ExtractWeb.Open('/game/sqpack', JSON.stringify(job.recipe));
  if (error) return { error: `${UNREADABLE}${error}` };

  const cache = await caches.open(ASSET_CACHE);
  const lists: Record<string, Record<string, unknown>> = {}, touched = new Set<string>();
  for (const list of Object.keys(LISTS)) lists[list] = await (await cache.match(assetUrlOf(list)))?.json() ?? {};

  let made: Kept[] = [], last = performance.now();
  // Lists first, then the records that vouch for them.
  const commit = async (): Promise<void> => {
    for (const list of touched) await cache.put(assetUrlOf(list), json(lists[list]));
    touched.clear();
    await keep(made);
    post({ kind: 'kept', items: made });
    made = [];
    last = performance.now();
  };

  // For the times in plan.ts.
  const took: Record<string, [items: number, mb: number, seconds: number]> = {};
  const tell = (): void => post({ kind: 'log', line: `Took ${JSON.stringify(took, (_, v) => typeof v === 'number' ? Number(v.toFixed(2)) : v)}, ${Math.round(rt.Module.HEAPU8.length / 1e6)} MB of memory` });
  for (const [n, { id, replaces }] of job.items.entries()) {
    const began = performance.now();
    const out = `/out${n}`;
    short = false;
    let result: { lines?: Record<string, Record<string, unknown>>; error?: string };
    try { result = JSON.parse(ExtractWeb.Make(id, out)); } catch (e) { result = { error: said(e) }; short = true; }
    const { lines, error: broken } = result;
    short ||= NO_MEMORY.test(broken ?? '');
    // Made without all its pictures, or not at all: once more with empty memory.
    if (short) {
      if (n) { await commit(); return { rest: n }; }
      throw new Error(`no memory for ${id}: ${broken ?? 'pictures missing'}`);
    }
    const files = take(FS, out);
    if (broken) console.warn(id, broken);
    const empty = !!broken || (!files.length && !Object.keys(lines ?? {}).length);
    if (empty && essential(id)) { failed.push(id); continue; }
    const store = async (): Promise<void> => {
      // An item half replaced must not pass for a whole one.
      if (replaces) { await commit(); await forget([id]); }
      try {
        for (let i = 0; i < files.length; i += 100)
          await Promise.all(files.slice(i, i + 100).map((f) => cache.put(assetUrlOf(f.name), new Response(f.bytes, { headers: { 'content-type': contentType(f.name) } }))));
      } catch (e) {
        await Promise.all(files.map((f) => cache.delete(assetUrlOf(f.name))));
        // The items before this one are whole. Their lists may still not fit.
        await commit().catch(() => {});
        throw e;
      }
      for (const [list, own] of Object.entries(lines ?? {})) { Object.assign(lists[list] ??= {}, own); touched.add(list); }
      made.push({ id, print: job.prints[id], code: job.code, ref: job.ref, game: job.game, files: files.map((f) => f.name), size: files.reduce((t, f) => t + f.bytes.length, 0), ...(empty ? { lost: true } : {}) });
      if (replaces) await commit();
    };
    await (replaces ? alone(store) : store());
    const t = took[kind(id)] ??= [0, 0, 0];
    t[0]++; t[1] += files.reduce((sum, f) => sum + f.bytes.length, 0) / 1e6; t[2] += (performance.now() - began) / 1000;
    if (made.length >= 100 || performance.now() - last > 1000) await commit();
    if (rt.Module.HEAPU8.length > ENOUGH && n + 1 < job.items.length) { await commit(); tell(); return { rest: n + 1 }; }
  }
  await commit();
  tell();
  return {};
}

// While no tab has a fight running, so that none finds its files changed under it.
async function alone(act: () => Promise<void>): Promise<void> {
  const slow = setTimeout(() => post({ kind: 'waiting', on: true }), 1000);
  await navigator.locks.request(RUN_LOCK, async () => { clearTimeout(slow); post({ kind: 'waiting', on: false }); await act(); });
}

// Everything the extractor wrote into a folder, which is emptied.
function take(FS: any, top: string): { name: string; bytes: Uint8Array<ArrayBuffer> }[] {
  const files: { name: string; bytes: Uint8Array<ArrayBuffer> }[] = [];
  const walk = (dir: string, rel: string): void => {
    for (const name of FS.readdir(dir) as string[]) {
      if (name === '.' || name === '..') continue;
      const path = `${dir}/${name}`;
      if (FS.isDir(FS.stat(path).mode)) { walk(path, `${rel}${name}/`); continue; }
      files.push({ name: `${rel}${name}`, bytes: FS.readFile(path) });
      FS.unlink(path);
    }
    FS.rmdir(dir);
  };
  if (FS.analyzePath(top).exists) walk(top, '');
  return files;
}

function contentType(name: string): string {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  return ({ json: 'application/json', csv: 'text/csv; charset=utf-8', png: 'image/png', glb: 'model/gltf-binary', ogg: 'audio/ogg', wav: 'audio/wav', bin: 'application/octet-stream' } as Record<string, string>)[ext]
    ?? 'application/octet-stream';
}

// Lumina reads archives a few bytes at a time; each file keeps its last aligned 1 MiB block.
const BLOCK = 1 << 20;
const blocks = new Map<GameFile, { start: number; bytes: Uint8Array }>();

function readCached(source: GameFile, position: number, length: number): Uint8Array {
  if (length > BLOCK) return readRange(source, position, length);
  let block = blocks.get(source);
  if (!block || position < block.start || position + length > block.start + block.bytes.length) {
    const start = Math.floor(position / BLOCK) * BLOCK;
    const size = source.file?.size ?? source.size ?? 0;
    const end = Math.min(size, Math.max(start + BLOCK, position + length));
    block = { start, bytes: readRange(source, start, end - start) };
    blocks.set(source, block);
  }
  return block.bytes.subarray(position - block.start, position - block.start + length);
}

// A file's bytes, read synchronously: FileReaderSync over a File, or a ranged request for a URL.
function readRange(source: GameFile, position: number, length: number): Uint8Array {
  if (source.file) return new Uint8Array(reader.readAsArrayBuffer(source.file.slice(position, position + length)));
  const xhr = new XMLHttpRequest();
  xhr.open('GET', source.url!, false);
  xhr.responseType = 'arraybuffer';
  xhr.setRequestHeader('Range', `bytes=${position}-${position + length - 1}`);
  xhr.send();
  return new Uint8Array(xhr.response as ArrayBuffer);
}
const reader = new FileReaderSync();

// An Emscripten filesystem over the game files, like Emscripten's WORKERFS (which the .NET
// runtime doesn't link): directories from the paths, synchronous reads.
function readOnlyFiles(FS: any) {
  const DIR = 0o40555, FILE = 0o100444;
  const fs: any = {
    mount(mount: { opts: { files: GameFile[] } }) {
      const root = fs.createNode(null, '/', DIR);
      const dirs = new Map<string, any>([['', root]]);
      const parentOf = (path: string) => {
        const parts = path.split('/');
        let parent = root, sofar = '';
        for (const part of parts.slice(0, -1)) {
          sofar = sofar ? `${sofar}/${part}` : part;
          if (!dirs.has(sofar)) dirs.set(sofar, fs.createNode(parent, part, DIR));
          parent = dirs.get(sofar);
        }
        return parent;
      };
      for (const f of mount.opts.files) fs.createNode(parentOf(f.path), f.path.slice(f.path.lastIndexOf('/') + 1), FILE, f);
      return root;
    },
    createNode(parent: any, name: string, mode: number, file?: GameFile) {
      const node = FS.createNode(parent, name, mode);
      node.mode = mode;
      node.node_ops = fs.node_ops;
      node.stream_ops = fs.stream_ops;
      node.timestamp = Date.now();
      node.size = file ? file.file?.size ?? file.size ?? 0 : 4096;
      node.contents = file ?? {};
      if (parent) parent.contents[name] = node;
      return node;
    },
    node_ops: {
      getattr(node: any) {
        const time = new Date(node.timestamp);
        return { dev: 1, ino: node.id, mode: node.mode, nlink: 1, uid: 0, gid: 0, rdev: 0, size: node.size,
          atime: time, mtime: time, ctime: time, blksize: 4096, blocks: Math.ceil(node.size / 4096) };
      },
      setattr() { throw new FS.ErrnoError(63); },
      lookup() { throw new FS.ErrnoError(44); },
      mknod() { throw new FS.ErrnoError(63); },
      rename() { throw new FS.ErrnoError(63); },
      unlink() { throw new FS.ErrnoError(63); },
      rmdir() { throw new FS.ErrnoError(63); },
      readdir(node: any) { return ['.', '..', ...Object.keys(node.contents)]; },
      symlink() { throw new FS.ErrnoError(63); },
    },
    stream_ops: {
      read(stream: any, buffer: Uint8Array, offset: number, length: number, position: number) {
        if (position >= stream.node.size) return 0;
        const bytes = readCached(stream.node.contents as GameFile, position, Math.min(length, stream.node.size - position));
        buffer.set(bytes, offset);
        return bytes.length;
      },
      write() { throw new FS.ErrnoError(29); },
      llseek(stream: any, offset: number, whence: number) {
        let position = offset;
        if (whence === 1) position += stream.position;
        else if (whence === 2) position += stream.node.size;
        if (position < 0) throw new FS.ErrnoError(28);
        return position;
      },
    },
  };
  return fs;
}
