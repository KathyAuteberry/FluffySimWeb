// Starts the page's development server and a headless Chromium of its own, and talks to its one tab.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

// --name value, or --name alone for true.
export function options() {
  const args = {};
  for (let i = 2; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (!a.startsWith('--')) continue;
    const next = process.argv[i + 1];
    args[a.slice(2)] = next === undefined || next.startsWith('--') ? true : process.argv[++i];
  }
  return args;
}

// `heard` is told every browser event (method, params).
export async function launch({ web, out, width, height, browser: path, heard = () => {} }) {
  sweep(out);
  const profileDir = join(out, `.browser-${process.pid}`);
  const remove = () => rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  mkdirSync(profileDir, { recursive: true });
  let browser;
  const kill = (signal) => { try { process.kill(-browser.pid, signal); } catch { /* never started, or already gone */ } };
  // The last resort, for a script that throws or exits without close().
  process.on('exit', () => { kill('SIGKILL'); remove(); });
  const vite = await import(pathToFileURL(createRequire(join(web, 'package.json')).resolve('vite')).href);
  const server = await vite.createServer({
    root: web, logLevel: 'error', cacheDir: join(profileDir, 'vite'), clearScreen: false,
    server: { port: 0, strictPort: false, hmr: false, watch: null, host: '127.0.0.1' },
  });
  await server.listen(5400 + (process.pid % 500));
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;

  browser = spawn(path ?? process.env.BENCH_BROWSER ?? chromium(), [
    '--headless=new', `--user-data-dir=${join(profileDir, 'data')}`, '--remote-debugging-port=0', `--window-size=${width},${height}`,
    '--no-first-run', '--no-default-browser-check', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--disable-extensions', '--force-device-scale-factor=1',
    '--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl', '--disable-gpu-vsync', '--disable-frame-rate-limit',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  if (browser.pid) writeFileSync(join(profileDir, 'pid'), String(browser.pid));

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 800));
    kill('SIGKILL');
    remove();
    await server.close();
  }
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { void close().then(() => process.exit(1)); });

  try {
    const endpoint = await new Promise((ok, fail) => {
      let text = '';
      const timer = setTimeout(() => fail(new Error(`browser never opened its port:\n${text}`)), 30000);
      browser.stderr.on('data', (d) => { text += d; const m = /DevTools listening on (ws:\S+)/.exec(text); if (m) { clearTimeout(timer); ok(m[1]); } });
      browser.on('exit', () => fail(new Error(`browser exited:\n${text}`)));
    });
    const http = `http://${new URL(endpoint).host}`;
    // A tab of our own: Vivaldi's first page is its interface.
    const target = await (await fetch(`${http}/json/new?about:blank`, { method: 'PUT' })).json();
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => { socket.onopen = r; });
    const waiting = new Map();
    let id = 0;
    socket.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.method) heard(m.method, m.params);
      if (m.method === 'Runtime.exceptionThrown') console.error('page:', m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') console.error('page:', ...m.params.args.map((a) => a.value ?? a.description));
      const w = waiting.get(m.id);
      if (w) { waiting.delete(m.id); m.error ? w[1](new Error(m.error.message)) : w[0](m.result); }
    };
    const send = (method, params = {}) => new Promise((ok, fail) => { waiting.set(++id, [ok, fail]); socket.send(JSON.stringify({ id, method, params })); });
    const run = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: readFileSync(join(here, 'page.js'), 'utf8') });
    return { run, send, close, origin };
  } catch (e) { await close(); throw e; }
}

// Clears up after runs that were killed outright, whose browser lives on: /tmp is often memory, and each
// profile holds some 200 MB.
function sweep(out) {
  for (const d of existsSync(out) ? readdirSync(out) : []) {
    const run = /^\.browser-(\d+)$/.exec(d)?.[1], dir = join(out, d);
    if (!run) continue;
    try { process.kill(Number(run), 0); continue; } catch (e) { if (e.code !== 'ESRCH') continue; }
    try {
      const pid = Number(readFileSync(join(dir, 'pid'), 'utf8'));
      // The number may belong to another program by now.
      if (pid > 1 && readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(join(dir, 'data'))) process.kill(-pid, 'SIGKILL');
    } catch { /* its browser is gone */ }
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

export async function loaded(run) {
  for (let n = 0; !(await run('!!window.__bench && !!window.__fsw').catch(() => false)); n++) {
    if (n > 200) throw new Error('the page never loaded');
    await new Promise((r) => setTimeout(r, 100));
  }
}

// Vivaldi's headless mode never navigates a tab, so a plain Chromium it is: Playwright's newest, or the system's.
function chromium() {
  const cache = join(homedir(), '.cache/ms-playwright');
  const found = existsSync(cache) ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)))
    .map((d) => join(cache, d, 'chrome-linux/chrome')).find(existsSync) : null;
  return found ?? 'chromium';
}
