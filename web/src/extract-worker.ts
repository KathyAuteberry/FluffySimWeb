// Runs the asset extractor (tools/ExtractWeb, .NET wasm) over the player's own game install.
// The picked sqpack files are mounted read-only: each read is a synchronous slice of the File,
// so the multi-gigabyte archives are never loaded whole. What the extractor writes is stored in
// the page's cache, where the service worker serves it as /assets/….
/// <reference lib="webworker" />

import { ASSET_CACHE, EXTRACT_STAMP, extractorBuild, type ExtractMessage, type ExtractRequest, type GameFile } from './extract-types';

const post = (m: ExtractMessage) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

const origin = new URL(import.meta.env.BASE_URL, self.location.origin).href;
const request = new Promise<ExtractRequest>((resolve) => self.addEventListener('message', (e) => resolve((e as MessageEvent<ExtractRequest>).data), { once: true }));
// The runtime has to start at the worker's top level: created from inside a message handler, it
// never finishes starting.
const runtime = (async () => {
  const importStatic = new Function('url', 'return import(url)') as (url: string) => Promise<{ dotnet: any }>;
  const { dotnet } = await importStatic(`${origin}extract/_framework/dotnet.js`);
  return dotnet.create();
})();

run().catch((err: unknown) => post({ kind: 'done', error: String((err as Error)?.stack ?? err), stored: 0 }));

async function run(): Promise<void> {
  const { files, filter } = await request;
  post({ kind: 'log', line: 'Starting the extractor…' });
  const rt = await runtime;
  rt.setModuleImports('extract', { log: (line: string) => post({ kind: 'log', line }) });
  const FS = rt.Module.FS;

  FS.mkdir('/game');
  FS.mount(readOnlyFiles(FS), { files }, '/game');
  FS.mkdir('/dump');
  const index = await (await fetch(`${origin}data/dump/index.json`)).text();
  FS.writeFile('/dump/index.json', index);
  for (const s of JSON.parse(index).scenarios as { file: string }[])
    FS.writeFile(`/dump/${s.file}`, await (await fetch(`${origin}data/dump/${encodeURIComponent(s.file)}`)).text());

  post({ kind: 'log', line: `Reading ${files.length} game files…` });
  await rt.runMain();
  const exports = await rt.getAssemblyExports('FluffySim.Web.Extract');
  const error: string = exports.ExtractWeb.Run('/game/sqpack', '/dump', '/out', filter);

  if (error) { post({ kind: 'done', error, stored: 0 }); return; }

  // Without its stamp an extraction counts as unfinished, so that one cut short isn't played from.
  const cache = await caches.open(ASSET_CACHE);
  await cache.delete(`${origin}${EXTRACT_STAMP}`);
  let stored = 0;
  const walk = async (dir: string, rel: string): Promise<void> => {
    for (const name of FS.readdir(dir) as string[]) {
      if (name === '.' || name === '..') continue;
      const path = `${dir}/${name}`;
      if (FS.isDir(FS.stat(path).mode)) { await walk(path, `${rel}${name}/`); continue; }
      const bytes: Uint8Array = FS.readFile(path);
      await cache.put(`${origin}assets/${rel}${name}`, new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { 'content-type': contentType(name) } }));
      FS.unlink(path);
      if (++stored % 100 === 0) post({ kind: 'progress', stored });
    }
  };
  await walk('/out', '');
  const missing: string[] = [];
  for (const need of NEEDED) if (!(await cache.match(`${origin}assets/${need}`))) missing.push(need);
  if (missing.length) { post({ kind: 'done', error: `The game folder seems incomplete: ${missing.join(', ')} could not be made from it.`, stored }); return; }
  const build = await extractorBuild(origin);
  if (build) await cache.put(`${origin}${EXTRACT_STAMP}`, new Response(build, { headers: { 'content-type': 'text/plain' } }));
  post({ kind: 'done', error: '', stored });
}

// What the page cannot start without.
const NEEDED = ['sheets/Action.csv', 'sheets/Status.csv', 'icons/manifest.json', 'bnpc/manifest.json', 'humans/manifest.json', 'territory/1238/arena.glb'];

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
