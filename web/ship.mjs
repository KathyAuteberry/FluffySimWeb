// What a built copy may contain. Square Enix files must never be in it, so nothing is copied from
// public/ unless it is named here, and every file that ends up in dist is then checked by content.
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { inPublicVersion } from './src/offer.ts';
import { FLUFFYSIM_URL, SOURCE_URL } from './src/source.ts';
import { published, state } from './origin.mjs';

// Vite puts our own code here; "assets" is the address of the visitor's extracted files.
export const CODE_DIR = "app";

const NOT_FOUND = `<!doctype html><html lang="en"><meta charset="UTF-8"><title>Not found</title><p>Nothing here. <a href="/">FluffySim Web</a></p></html>\n`;

// Read by the host, never served. Files named after their contents can be kept for good; the host has a browser ask
// again for the rest. Nobody may put the page into a frame on another site.
const HEADERS = `/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
/${CODE_DIR}/*
  Cache-Control: public, max-age=31536000, immutable
/_framework/*.wasm
  Cache-Control: public, max-age=31536000, immutable
/extract/_framework/*.wasm
  Cache-Control: public, max-age=31536000, immutable
`;

// The copy for testing (npm run deploy:next) says what it is, and search engines leave it out.
const NEXT = process.env.FSW_NEXT === "1";
const UNLISTED = `/*
  X-Robots-Tag: noindex
`;

// Cloudflare's free static hosting takes no more.
const MAX_FILE = 25 * 1024 * 1024, MAX_FILES = 20000;

const ALLOWED = [
  /^index\.html$/, /^404\.html$/, /^asset-sw\.js$/, /^licenses\.txt$/, /^_headers$/,
  new RegExp(`^${CODE_DIR}/[\\w.-]+\\.(js|css|wasm)$`),
  /^(extract\/)?_framework\/[\w.-]+\.(js|wasm)$/,
  new RegExp(`^${CODE_DIR}/icon-[\\w-]+\\.png$`), // Ours, and nothing else: see contents().
  /^data\/dump\/[\p{L}\p{N}_.-]+\.json$/u, /^data\/needs\.json$/,
  /^progress\/(index\.html|gallery\.json|shots\/[\w-]+\.webp)$/, // Our own screenshots, and nothing else: see contents().
];

// The development progress page: its screenshots are the only pictures of the game a build may have, and only
// those its gallery lists.
const PROGRESS = join(import.meta.dirname, "public/progress");
const shots = () => JSON.parse(readFileSync(join(PROGRESS, "gallery.json"), "utf8")).flatMap((c) => c.shots.map((s) => s.file));

// ---- Copying ---------------------------------------------------------------------------------

export function ship(publicDir, dist, notices) {
  cpSync(join(publicDir, "asset-sw.js"), join(dist, "asset-sw.js"));
  for (const runtime of ["_framework", "extract/_framework"]) copyRuntime(join(publicDir, runtime), join(dist, runtime));
  for (const file of ["index.html", "gallery.json", ...shots()]) cpSync(join(PROGRESS, file), join(dist, "progress", file));
  const offered = copyNeeds(publicDir, dist);
  copyDump(join(publicDir, "data/dump"), join(dist, "data/dump"), offered);
  writeFileSync(join(dist, "licenses.txt"), `${notices}\nSource code of this copy:\n${sources(resolve(publicDir, "../..")).map((s) => `  ${s.name}: ${at(s)}`).join("\n")}\n`);
  // Without one, Cloudflare Pages answers a missing file with the page itself and a 200.
  writeFileSync(join(dist, "404.html"), NOT_FOUND);
  writeFileSync(join(dist, "_headers"), NEXT ? HEADERS + UNLISTED : HEADERS);
}

const START = "/*json-start*/", END = "/*json-end*/";

// Only what the runtime's own start-up list names: no debug symbols (they hold paths of the computer
// that built them), source maps, packed duplicates or development helpers.
function copyRuntime(from, to) {
  const boot = readFileSync(join(from, "dotnet.js"), "utf8");
  const at = boot.indexOf(START), end = boot.indexOf(END);
  if (at < 0 || end < 0) throw new Error(`${from}/dotnet.js has no start-up list`);
  const config = JSON.parse(boot.slice(at + START.length, end)), r = config.resources;
  delete r.pdb;
  delete r.libraryInitializers;
  delete r.modulesAfterConfigLoaded;
  mkdirSync(to, { recursive: true });
  for (const list of Object.values(r)) if (Array.isArray(list)) for (const { name } of list) cpSync(join(from, name), join(to, name), { dereference: true });
  const text = boot.slice(0, at + START.length) + JSON.stringify(config) + boot.slice(end);
  writeFileSync(join(to, "dotnet.js"), text.replace(/\n\/\/# sourceMappingURL=.*/g, ""));
}

// The simulator's notes on which ids each offered scenario uses. Copied field
// by field, so that text can only come along under a name that is ours.
function copyDump(from, to, offered) {
  mkdirSync(to, { recursive: true });
  const read = (file) => JSON.parse(readFileSync(join(from, file), "utf8")), write = (file, o) => writeFileSync(join(to, file), JSON.stringify(o));
  const index = read("index.json");
  const scenarios = index.scenarios.filter((s) => offered.has(s.id));
  write("index.json", { scenarios: scenarios.map(({ id, file, runs }) => ({ id, file, seconds: runs[0].duration })), party: index.party });
  for (const { id, file } of scenarios) {
    const { assets, runs } = read(file);
    write(file, { id, runs: [{ origin: runs[0].origin }], assets });
  }
}

// What each fight needs from the visitor's game, and how the extractor makes it: names, sizes and
// fingerprints (tools/Extract, Items.cs). A list written by other code than the extractor in the build
// would ask visitors for the wrong files, so that is refused. Fights the page doesn't offer are left out,
// with the items only they need; returns the ids of the rest.
function copyNeeds(publicDir, dist) {
  const path = join(publicDir, "data/needs.json");
  if (!existsSync(path)) throw new Error("No list of the files each fight needs: run tools/extract.sh \"\" first.");
  const { source, code, game, recipe, items, common, scenarios } = JSON.parse(readFileSync(path, "utf8"));
  const now = extractorSource();
  if (source !== now) throw new Error("The extractor has changed since it wrote data/needs.json: run tools/extract.sh \"\" again.");
  if (readFileSync(join(publicDir, "extract/source.txt"), "utf8").trim() !== now) throw new Error("The visitors' extractor is older than its source: run tools/sync-extract.sh again.");
  const dumped = JSON.parse(readFileSync(join(publicDir, "data/dump/index.json"), "utf8")).scenarios.map((s) => s.id).join();
  if (scenarios.map((s) => s.id).join() !== dumped) throw new Error("data/needs.json and data/dump name different fights: run tools/extract.sh \"\" again.");
  const { actions, timelines, eObjs, bnpcs, arenas, party } = recipe;
  const offered = scenarios.filter(inPublicVersion);
  if (!offered.length) throw new Error("data/needs.json has none of the fights of src/offer.ts.");
  const used = [...new Set([...common, ...offered.flatMap((s) => s.items)])].sort((a, b) => a - b), at = new Map(used.map((n, i) => [n, i]));
  const renumber = (list) => list.map((n) => at.get(n));
  mkdirSync(join(dist, "data"), { recursive: true });
  writeFileSync(join(dist, "data/needs.json"), JSON.stringify({
    code, game, recipe: { actions, timelines, eObjs, bnpcs, arenas, party }, items: used.map((n) => items[n]), common: renumber(common),
    scenarios: offered.map(({ id, duty, phase, name, native, items }) => ({ id, duty, phase, name, native, items: renumber(items) })),
  }));
  return new Set(offered.map((s) => s.id));
}

// The same fingerprint as Source() in tools/Extract/Items.cs.
export function extractorSource() {
  const dir = resolve(import.meta.dirname, "../tools/Extract"), hash = createHash("sha256");
  const files = readdirSync(dir).filter((f) => f.endsWith(".cs") && f !== "Program.cs").map((f) => [f, join(dir, f)]);
  files.push(["ScdOgg.cs", resolve(dir, "../../../FluffySim/AnoMech/Core/Game/ScdOgg.cs")], ["HotbarActions.cs", resolve(dir, "../../sim/FluffySim.Web.Sim/Host/HotbarActions.cs")]);
  for (const [, file] of files.sort((a, b) => (a[0] < b[0] ? -1 : 1))) hash.update(readFileSync(file));
  return hash.digest("hex").slice(0, 8);
}

// ---- Checking --------------------------------------------------------------------------------

// Beginnings of the game's own formats and of the media the extractor writes. Libraries know some of
// these names too, so each is followed by what a real file has next.
const FORMATS = [
  ["sqpack archive", /SqPack\0\0[\0-\x04]\0\0\0/], ["sound", /SEDBSSCF[\0-\x08]\0\0\0[\0\x01]\x04/], ["effect", /XFVA[^]{4}reV\0/], ["level", /(LGB1|SGB1)[^]{4}[\x01-\x40]\0\0\0(LGP1|SCN1)/],
  ["sheet", /EXDF\0\x02|EXHF\0\x03|EXLT,2/], ["timeline", /TMLB[^]{4}[\x01-\xff][\0-\x10]\0\0TMDH/], ["skeleton", /blks\d{4}/], ["animation", /pap [\0-\x04]\0\x02\0/],
  ["model", /glTF[\x01\x02]\0\0\0/], ["music", /OggS\0\x02\0{8}/], ["WAV sound", /RIFF[^]{4}WAVEfmt /], ["WebP picture", /RIFF[^]{4}WEBPVP8/],
  ["PNG picture", /\x89PNG\r\n\x1a\n\0\0\0\rIHDR/], ["JPEG picture", /\xff\xd8\xff[\xe0\xe1]..(JFIF|Exif)\0/], ["DDS picture", /DDS \x7c\0\0\0/], ["video", /\x1a\x45\xdf\xa3[^]{0,40}webm|ftyp(isom|mp42|avif)/],
  ["packed file", /PK\x03\x04[\x0a-\x2d]\0|\x1f\x8b\x08[\0\x08][^]{4}[\0\x02\x04][\x03\xff\0]/],
];
// Dalamud carries one picture, its own noise texture for the window background.
const KNOWN = new Set(["PNG picture 60ecf2"]);

export function check(dist, publicDir) {
  const problems = [], files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name), at = relative(dist, path).split(sep).join("/"), stat = lstatSync(path);
      if (stat.isDirectory()) { walk(path); continue; }
      if (!stat.isFile()) { problems.push(`${at}: a link`); continue; }
      if (!ALLOWED.some((a) => a.test(at))) { problems.push(`${at}: not on the list of files a build may have`); continue; }
      if (stat.size > MAX_FILE) problems.push(`${at}: larger than the 25 MiB a file may have on the host`);
      files.push({ at, bytes: readFileSync(path) });
    }
  };
  walk(dist);
  if (files.length > MAX_FILES) problems.push(`${files.length} files: the host takes ${MAX_FILES}`);
  const local = fingerprints(publicDir);
  for (const { at, bytes } of files) for (const p of [...contents(at, bytes), ...local(at.startsWith("data/") ? unnamed(bytes) : bytes)]) problems.push(`${at}: ${p}`);
  if (problems.length) throw new Error(`This build must not be served:\n  ${problems.slice(0, 40).join("\n  ")}${problems.length > 40 ? `\n  and ${problems.length - 40} more` : ""}`);
  return { files: files.length, bytes: files.reduce((n, f) => n + f.bytes.length, 0), compared: local.count };
}

// The lists name game files by path, and some extracted files name the same ones. Only a whole string that
// is nothing but such a path is left out of the comparison.
const unnamed = (bytes) => Buffer.from(bytes.toString("latin1").replace(/"[a-z0-9_]+(\/[\w.-]+)+\.(avfx|atex|tex|scd)"/g, '""'), "latin1");

function* contents(at, bytes) {
  if (at.endsWith(".png")) {
    if (!bytes.equals(readFileSync(join(import.meta.dirname, "icon.png")))) yield "is not our own icon";
    return;
  }
  const raw = bytes.toString("latin1");
  if (at.startsWith("progress/")) {
    const file = at.slice("progress/".length), own = join(PROGRESS, file);
    if (file.startsWith("shots/") && !shots().includes(file)) yield "is not in the gallery";
    else if (!bytes.equals(readFileSync(own))) yield "is not our own file";
    if (raw.includes(homedir())) yield "holds a path of this computer";
    return;
  }
  for (const [name, sign] of FORMATS) {
    const hit = sign.exec(raw);
    if (hit && !KNOWN.has(`${name} ${createHash("sha256").update(bytes.subarray(hit.index, hit.index + 4096)).digest("hex").slice(0, 6)}`)) yield `holds a ${name}`;
  }
  if (raw.includes(homedir())) yield "holds a path of this computer";
  if (at.endsWith(".wasm")) {
    if (!raw.startsWith("\0asm")) yield "is not WebAssembly";
    return;
  }
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { yield "is not text"; return; }
  if (text.includes("\0") && !at.endsWith(".js")) yield "is not text";
  if (/data:(image|audio|video|model)\/[\w.+-]+;base64,[\w+/=]{400}/.test(text) || /[A-Za-z0-9+/]{4000}/.test(text)) yield "has a file packed into it";
  if (at.endsWith(".json")) yield* dump(at, text);
}

function* dump(at, text) {
  let json;
  try { json = JSON.parse(text); } catch { yield "is not JSON"; return; }
  const strings = [];
  const walk = (value, path) => {
    if (typeof value === "string") strings.push([path, value]);
    else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) walk(v, Array.isArray(value) ? path : `${path}.${k}`);
  };
  walk(json, "");
  for (const [path, value] of strings) {
    // FluffySim's own names for its scenarios and seats, effect paths, and "slot:state" pairs.
    const fine = path === ".id" || path === ".scenarios.id" || path === ".scenarios.file" || path === ".party.Name"
      || (at === "data/needs.json" && listed(path, value)) || (path === ".assets.vfx" && /^[\w/]+\.avfx$/.test(value)) || (path === ".assets.mapEffect" && /^\d+:[0-9A-F]{8}$/.test(value));
    if (!fine) yield `has text at ${path}`;
  }
}

const listed = (path, value) => /^\.scenarios\.(id|duty|phase|name)$/.test(path) || (path === ".code" && /^[0-9a-f]{8}$/.test(value)) || (path === ".game" && /^[\d.]+$/.test(value))
  || (path === ".items" && /^([0-9a-f]{8}|sheets|names\/ja|icons|tables|(territory|bnpc|humans|limit|bgm|eobj)\/\d+|[\w/.-]+\.(avfx|atex|tex|scd))$/.test(value));

// Pieces of whatever game data this computer has extracted, to look for in the build: a few from
// every file, and the longer texts of the sheets in the two encodings a program would hold them in.
function fingerprints(publicDir) {
  const SIZE = 32, starts = new Uint8Array(1 << 24), pieces = new Map();
  const start = (b, i) => (b[i] | b[i + 1] << 8 | b[i + 2] << 16) ^ (b[i + 3] << 12);
  const add = (piece, from) => {
    if (piece.length < SIZE || new Set(piece).size < 12) return;
    starts[start(piece, 0) & 0xffffff] = 1;
    const key = piece.toString("latin1", 0, SIZE), rest = piece.toString("latin1", SIZE);
    if (!pieces.has(key)) pieces.set(key, []);
    pieces.get(key).push({ rest, from });
  };
  const walk = (dir, at) => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const stat = statSync(join(dir, e.name));
      if (stat.isDirectory()) { walk(join(dir, e.name), `${at}${e.name}/`); continue; }
      if (!stat.isFile() || e.name === "extract-build.txt") continue;
      const b = readFileSync(join(dir, e.name)), from = at + e.name;
      for (const part of [0.1, 0.3, 0.5, 0.7, 0.9]) { const i = Math.floor(b.length * part); add(b.subarray(i, i + SIZE), from); }
      const texts = e.name.endsWith(".csv") ? /[^,"\n]{40}/g : at === "assets/lines/" ? /[^"\\\n]{34}|[^"\\\x00-\x7f]{14}/g : at === "assets/names/" ? /[^"\\\x00-\x7f]{14}/g : null;
      if (texts) for (const [text] of b.toString("utf8").matchAll(texts)) { add(Buffer.from(text, "utf8"), from); add(Buffer.from(text, "utf16le"), from); }
    }
  };
  walk(join(publicDir, "assets"), "assets/");
  walk(join(publicDir, "data/sheets"), "data/sheets/");
  const search = (b) => {
    const found = new Set();
    for (let i = 0; i + SIZE <= b.length; i++) {
      if (!starts[start(b, i) & 0xffffff]) continue;
      for (const { rest, from } of pieces.get(b.toString("latin1", i, i + SIZE)) ?? [])
        if (b.toString("latin1", i + SIZE, i + SIZE + rest.length) === rest) found.add(from);
    }
    return [...found].slice(0, 3).map((f) => `holds part of ${f}`);
  };
  search.count = pieces.size;
  return search;
}

// The AGPL: whoever is served a copy can get its source. A build for this computer is asked for by name.
export function refuseWithoutSource(url, local, isPublic) {
  if (local) return;
  const instead = "For a test on this computer only, run `npm run build:local`.";
  if (!url) throw new Error(`This build has no address for its source code, which the AGPL owes its visitors: set SOURCE_URL in web/src/source.ts to the public repository. ${instead}`);
  if (!isPublic) throw new Error(`This build links to its source at ${url}, and a link to a private repository leads nowhere. Once the repository is public, run \`FSW_SOURCE_IS_PUBLIC=1 npm run build\`. ${instead}`);
}

// What a build is made of: the page's own checkout, and the FluffySim commits that the sim and the extractor
// recorded when they were built (tools/sync-sim.sh, tools/sync-extract.sh).
export function sources(repository) {
  const record = (file) => { const path = join(repository, "web/public", file); return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null; };
  const sim = record("_framework/origin.json"), extractor = record("extract/_framework/origin.json");
  const fluffysim = { name: "FluffySim", url: FLUFFYSIM_URL, record: sim };
  return [{ name: "FluffySim Web", url: SOURCE_URL, dir: repository, record: state(repository) }, fluffysim,
    ...(extractor && extractor.commit === sim?.commit && extractor.dirty === sim.dirty ? [] : [{ ...fluffysim, name: "FluffySim in the extractor", record: extractor }])];
}

const at = ({ url, record }) => (record ? `${url}/tree/${record.commit}` : url);

// Why the source of a public build couldn't be had, or "" when it can. `dir` is a checkout that knows the commit.
export function unavailable(list) {
  for (const { name, url, dir, record } of list) {
    if (!record) return `There is no record of the ${name} commit in this build: run tools/sync-sim.sh and tools/sync-extract.sh.`;
    if (record.dirty) return `${name} was built from a checkout with uncommitted changes: commit them and build again.`;
    if (!published(dir ?? record.dir, url, record.commit)) return `${name} commit ${record.commit.slice(0, 12)} is not on ${url}, or the repository isn't public: publish it (or fetch, if the remote has moved on) and build again.`;
  }
  return "";
}

// ---- The Vite plugin --------------------------------------------------------------------------

export function shipPlugin(root) {
  const publicDir = resolve(root, "public");
  let dist = resolve(root, "dist");
  const local = process.env.FSW_LOCAL_BUILD === "1";
  let linked;
  return {
    name: "ship",
    config: (_, { command, isPreview }) => {
      // Missing files are 404s: Vite otherwise answers with the page itself.
      if (isPreview) return { appType: "mpa" };
      if (command === "build") return { build: { copyPublicDir: false, assetsDir: CODE_DIR } };
      return {};
    },
    configResolved(config) {
      dist = resolve(config.root, config.build.outDir);
      // The development server hands out the extracted game files and the install itself.
      const { host } = config.server;
      if (config.command === "build") {
        refuseWithoutSource(SOURCE_URL, local, process.env.FSW_SOURCE_IS_PUBLIC === "1");
        linked = sources(resolve(root, ".."));
        const why = local ? "" : unavailable(linked);
        if (why) throw new Error(`${why} For a test on this computer only, run \`npm run build:local\`.`);
      }
      if (config.command === "serve" && !config.isPreview && host !== undefined && !["localhost", "127.0.0.1", "::1"].includes(String(host)))
        throw new Error("The development server serves game files, so it only listens on this computer. Use `npm run build` and `vite preview` for others.");
    },
    transformIndexHtml: {
      order: "pre",
      handler: (html, ctx) => {
        const [page, sim] = linked ? linked.map(at) : [SOURCE_URL, FLUFFYSIM_URL];
        html = html.replace(/class="source-page"/g, `class="source-page" href="${page}"`).replace(/class="source-sim"/g, `class="source-sim" href="${sim}"`);
        if (NEXT) html = html.replace("<title>", "<title>Test version: ").replace(/<a id="progress-link"/, `<strong>Test version</strong> $&`);
        return ctx.server ? html : html.replace(/<a id="progress-link"[^]*?<\/a>/, `$& <a id="licenses-link" href="licenses.txt" target="_blank">Licences</a>`);
      },
    },
    closeBundle: {
      order: "post",
      handler(error) {
        if (error || this.meta.watchMode || this.environment?.config.command === "serve") return;
        try {
          ship(publicDir, dist, readFileSync(resolve(root, "licenses.txt"), "utf8"));
          const r = check(dist, publicDir);
          console.log(`No game files in the build: ${r.files} files, ${(r.bytes / 1e6).toFixed(0)} MB, compared with ${r.compared} pieces of this computer's game data.`);
        } catch (e) {
          rmSync(dist, { recursive: true, force: true });
          throw e;
        }
      },
    },
    // An older build, or one that something was added to, is not served either.
    configurePreviewServer() { check(dist, publicDir); },
  };
}
