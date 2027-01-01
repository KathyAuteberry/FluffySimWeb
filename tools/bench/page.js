// Runs in the page before its own scripts: takes over the clock, the frame loop and randomness, so
// the same frame of the same run can be drawn twice, and times what each frame costs.
(() => {
  const realNow = performance.now.bind(performance);
  const realTimeout = window.setTimeout.bind(window);
  const bench = window.__bench = {};
  let clock = 1000, queue = [], nextId = 1, seed = 1;
  performance.now = () => clock;
  window.requestAnimationFrame = (f) => { queue.push([nextId, f]); return nextId++; };
  window.cancelAnimationFrame = (id) => { queue = queue.filter(([i]) => i !== id); };
  // three.js names every object it makes with random digits. Left in the same sequence, making one
  // object more or less would move every particle after it, so in exact runs they draw elsewhere.
  const realRandom = Math.random.bind(Math);
  Math.random = () => {
    if (bench.exact) {
      const limit = Error.stackTraceLimit;
      Error.stackTraceLimit = 2;
      const naming = new Error().stack.includes('generateUUID');
      Error.stackTraceLimit = limit;
      if (naming) return realRandom();
    }
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // What a frame asked for that loading could have prepared, by name.
  let late = [];

  // What the page asks of WebGL each frame that can stall it: shader programs and uploads.
  const gl = { programs: 0, textures: 0, texturePixels: 0, bufferBytes: 0 };
  const P = WebGL2RenderingContext.prototype;
  const wrap = (name, note) => { const f = P[name]; P[name] = function (...a) { note(a); return f.apply(this, a); }; };
  wrap('linkProgram', () => { gl.programs++; });
  const image = (a) => { const s = a.find((x) => x && typeof x === 'object' && 'width' in x); gl.textures++; gl.texturePixels += s ? s.width * s.height : 0; };
  const picture = (a) => {
    image(a);
    const s = a.find((x) => x && typeof x === 'object' && 'width' in x);
    if (s && s.width * s.height > 1024) late.push(`texture ${s.width}×${s.height} ${s.src ?? s.constructor.name}`);
  };
  wrap('texImage2D', picture); wrap('texSubImage2D', picture);
  wrap('bufferData', (a) => { gl.bufferBytes += a[1]?.byteLength ?? (a[1] | 0); });
  wrap('bufferSubData', (a) => { gl.bufferBytes += a[2]?.byteLength ?? 0; });

  const wait = (ms) => new Promise((r) => realTimeout(r, ms));
  const channel = new MessageChannel(), resolvers = [];
  channel.port1.onmessage = () => resolvers.shift()?.();
  const yieldNow = () => new Promise((r) => { resolvers.push(r); channel.port2.postMessage(0); });

  const known = new Set();
  function newPrograms() {
    for (const p of view?.renderer.info.programs ?? []) {
      if (known.has(p.cacheKey)) continue;
      late.push(`shader ${p.name} ${difference(p.cacheKey)}`);
      known.add(p.cacheKey);
    }
  }
  // Where a shader's key departs from the most alike one already compiled.
  function difference(key) {
    const parts = key.split(',');
    let best = null;
    for (const k of known) {
      const other = k.split(',');
      if (other[0] !== parts[0] || other.length !== parts.length) continue;
      const d = parts.flatMap((v, i) => (v === other[i] ? [] : [`#${i} ${other[i].slice(0, 60)}→${v.slice(0, 60)}`]));
      if (!best || d.length < best.length) best = d;
    }
    return best ? best.slice(0, 6).join(' ') : `unlike any before ${key.replace(/\s+/g, ' ').slice(0, 160)}`;
  }

  let loading = 0;
  const realFetch = window.fetch.bind(window);
  window.fetch = (...a) => { loading++; late.push(`file ${a[0]?.url ?? a[0]}`); return realFetch(...a).finally(() => { loading--; }); };
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  Object.defineProperty(HTMLImageElement.prototype, 'src', { ...src, set(v) {
    loading++; late.push(`image ${v}`);
    const done = () => { loading--; this.removeEventListener('load', done); this.removeEventListener('error', done); };
    this.addEventListener('load', done); this.addEventListener('error', done);
    src.set.call(this, v);
  } });

  const spent = { sim: 0, update: 0, vfx: 0, render: 0 };
  function timed(object, name, key) {
    const f = object[name];
    object[name] = function (...a) { const t = realNow(); try { return f.apply(this, a); } finally { spent[key] += realNow() - t; } };
  }

  let ctx, ext, view, hooked = false;
  const pendingQueries = [];
  function hook() {
    const app = window.__fsw;
    view = app.view;
    ctx = view.renderer.getContext();
    ext = ctx.getExtension('EXT_disjoint_timer_query_webgl2');
    view.renderer.info.autoReset = false;
    timed(app.sim, 'frame', 'sim');
    timed(view, 'update', 'update');
    timed(view.effects.vfx, 'update', 'vfx');
    const render = view.render;
    view.render = function () {
      if (!bench.draw) return;
      const q = ext && bench.gpu ? ctx.createQuery() : null;
      if (q) ctx.beginQuery(ext.TIME_ELAPSED_EXT, q);
      const t = realNow();
      render.call(this);
      spent.render += realNow() - t;
      if (q) { ctx.endQuery(ext.TIME_ELAPSED_EXT); pendingQueries.push([q, bench.current]); }
    };
    hooked = true;
  }
  function readQueries() {
    while (pendingQueries.length) {
      const [q, row] = pendingQueries[0];
      if (!ctx.getQueryParameter(q, ctx.QUERY_RESULT_AVAILABLE)) return;
      if (!ctx.getParameter(ext.GPU_DISJOINT_EXT)) row.gpu = ctx.getQueryParameter(q, ctx.QUERY_RESULT) / 1e6;
      ctx.deleteQuery(q);
      pendingQueries.shift();
    }
  }

  const paths = new Map(), named = new Set();
  function effects() {
    for (const [path, p] of view.effects.vfx.defs) if (!named.has(path)) { named.add(path); p.then((d) => d && paths.set(d, path)); }
    const names = {};
    let particles = 0, sprites = 0;
    for (const e of view.effects.vfx.live) {
      if (!e.particles.length) continue;
      particles += e.particles.length;
      for (const p of e.particles) sprites += p.sprites?.length ?? 0;
      const n = (paths.get(e.def) ?? '?').split('/').pop().replace('.avfx', '');
      names[n] = (names[n] ?? 0) + e.particles.length;
    }
    return { particles, sprites, names };
  }

  Object.assign(bench, {
    gpu: true, draw: true, exact: false, current: {}, rows: [], shots: {},
    info() {
      const d = ctx.getExtension('WEBGL_debug_renderer_info');
      return { renderer: ctx.getParameter(d ? d.UNMASKED_RENDERER_WEBGL : ctx.RENDERER), timer: !!ext, width: ctx.drawingBufferWidth, height: ctx.drawingBufferHeight, samples: ctx.getParameter(ctx.SAMPLES) };
    },
    ready() { return !!window.__fsw?.sim && !!window.__fsw.last?.scenario; },
    // One frame, dt seconds of page time.
    step(dt) {
      if (!hooked && window.__fsw?.sim) hook();
      clock += dt * 1000;
      for (const k in spent) spent[k] = 0;
      for (const k in gl) gl[k] = 0;
      if (view) view.renderer.info.reset();
      const frame = queue; queue = [];
      bench.current = {};
      newPrograms(); late = [];
      const t = realNow();
      for (const [, f] of frame) f(clock);
      const cpu = realNow() - t;
      newPrograms();
      return Object.assign(bench.current, { cpu, late, ...spent, ...gl, calls: view?.renderer.info.render.calls ?? 0, triangles: view?.renderer.info.render.triangles ?? 0, t: window.__fsw?.last?.t ?? 0 });
    },
    async load(dt) {
      // The page's own three.js, for the overdraw pass.
      const source = await (await realFetch('/src/main.ts')).text();
      const url = /from "([^"]*\/three\.js[^"]*)"/.exec(source)?.[1];
      if (url) bench.three = await import(url);
      while (!bench.ready()) { bench.step(dt); await wait(20); }
      // The arena and its effects stream in after the first frames.
      for (let quiet = 0; quiet < 40; quiet = loading ? 0 : quiet + 1) { bench.step(0); await wait(25); }
      await window.__fsw.view.warmed;
    },
    running() { const s = window.__fsw.last?.status; return s === undefined || s === 'Running'; },
    restart(s) {
      seed = s;
      bench.before = window.__fsw.last?.t ?? 0;
      view.effects.clear();
      document.getElementById('tb-restart').click();
      window.__fsw.focus.set(100, 0, 100);
    },
    // Plays a run from its start. `settle`: hold each frame until what it asked for has loaded.
    async play({ dt, settle, until, shots = [], detail = true, overdrawEvery = 0, draw = true }) {
      bench.rows = []; bench.shots = {};
      bench.exact = !draw;
      let started = false, i = 0;
      // Some scenarios begin in the middle of their fight: the clock then never reads under a second.
      const before = bench.before ?? Infinity;
      bench.before = undefined;
      const want = [...shots].sort((a, b) => a - b);
      for (;;) {
        // `draw: false` draws only what leads up to a shot, which spares the GPU.
        bench.draw = draw || (started && want.length > 0 && (window.__fsw.last?.t ?? 0) + 4 * dt >= want[0]);
        const row = bench.step(dt);
        if (!started && (row.t < 1 || ((row.t <= before || row.t > before + 1) && bench.running()))) { started = true; while (want.length && want[0] < row.t) want.shift(); }
        if (detail) Object.assign(row, effects());
        if (started) bench.rows.push(row);
        if (started && want.length && row.t >= want[0]) { bench.shots[want.shift()] = bench.capture(); }
        bench.watch?.(row);
        if (overdrawEvery && bench.three && ++i % overdrawEvery === 0) row.overdraw = bench.overdraw();
        await yieldNow();
        if (settle) for (let n = 0; loading > 0 && n < 200; n++) await wait(5);
        readQueries();
        if (started && (row.t >= until || (!bench.running() && row.t > 5))) break;
      }
      bench.draw = true;
      for (let n = 0; pendingQueries.length && n < 300; n++) { await wait(10); ctx.flush(); readQueries(); }
      return bench.rows.length;
    },
    // The frame just drawn, as a PNG data URL: only valid before the page yields.
    capture() {
      const w = ctx.drawingBufferWidth, h = ctx.drawingBufferHeight, px = new Uint8Array(w * h * 4);
      ctx.bindFramebuffer(ctx.FRAMEBUFFER, null);
      ctx.readPixels(0, 0, w, h, ctx.RGBA, ctx.UNSIGNED_BYTE, px);
      view.renderer.resetState();
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const im = new ImageData(w, h);
      for (let y = 0; y < h; y++) im.data.set(px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
      for (let i = 3; i < im.data.length; i += 4) im.data[i] = 255;
      c.getContext('2d').putImageData(im, 0, 0);
      return c.toDataURL('image/png');
    },
    // How many times the effects cover the screen: every particle drawn flat into a small float
    // target, counting layers. Ignores depth, so it is an upper bound.
    overdraw() {
      const r = view.renderer, S = bench.overdrawState ??= make();
      const old = { target: r.getRenderTarget(), tone: r.toneMapping, clear: r.autoClear };
      S.scene.children = [view.effects.vfx.group];
      r.setRenderTarget(S.target); r.toneMapping = 0; r.autoClear = true;
      const parent = view.effects.vfx.group.parent;
      r.render(S.scene, view.camera);
      view.effects.vfx.group.parent = parent;
      const px = new Float32Array(S.w * S.h * 4);
      r.readRenderTargetPixels(S.target, 0, 0, S.w, S.h, px);
      r.setRenderTarget(old.target); r.toneMapping = old.tone; r.autoClear = old.clear;
      let sum = 0, max = 0;
      for (let i = 0; i < px.length; i += 4) { sum += px[i]; if (px[i] > max) max = px[i]; }
      return { mean: sum / (S.w * S.h), max };
      function make() {
        const { MeshBasicMaterial, Scene, WebGLRenderTarget, FloatType, AdditiveBlending, DoubleSide } = bench.three, w = 320, h = 180;
        const scene = new Scene();
        scene.overrideMaterial = new MeshBasicMaterial({ blending: AdditiveBlending, transparent: true, depthTest: false, depthWrite: false, side: DoubleSide, toneMapped: false, fog: false });
        return { w, h, scene, target: new WebGLRenderTarget(w, h, { type: FloatType }) };
      }
    },
  });
})();
