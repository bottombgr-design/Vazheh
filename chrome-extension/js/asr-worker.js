// SPDX-License-Identifier: GPL-3.0-or-later
// Recognition worker around tinyasr's C API (WebAssembly). The threading host follows tinyasr's web demo.
"use strict";
let MEM, x, ctl, helpers = 0, model = 0, session = 0, vad, para, lid = 0;

const mem = () => new Uint8Array(MEM.buffer);
const str = p => { if (!p) return null; const m = mem(); let e = p; while (m[e]) e++; return new TextDecoder().decode(m.slice(p, e)); };
const put = bytes => { const p = x.tinyasr_alloc(bytes.length); mem().set(bytes, p); return [p, bytes.length]; };
const cstr = s => put(new TextEncoder().encode(s + "\0"));
const free = ([p, n]) => x.tinyasr_dealloc(p, n);
function withPcm(a, f) {
  const p = x.tinyasr_alloc(a.length * 4);
  new Float32Array(MEM.buffer, p, a.length).set(a);
  try { return f(p); } finally { x.tinyasr_dealloc(p, a.length * 4); }
}
function withError(f) {
  const err = x.tinyasr_alloc(512);
  mem()[err] = 0;
  const out = f(err, 512), message = str(err);
  x.tinyasr_dealloc(err, 512);
  if (!out) throw new Error(message || "the speech engine could not start");
  return out;
}

function parallel_for(n, task, ctx) {
  ctl[1] = n; ctl[4] = task; ctl[5] = ctx; Atomics.store(ctl, 2, 0); Atomics.store(ctl, 3, 0);
  Atomics.add(ctl, 0, 1); Atomics.notify(ctl, 0);
  for (;;) { const i = Atomics.add(ctl, 2, 1); if (i >= n) break; x.tinyasr_web_task(task, ctx, i); }
  for (let k = 0, d; (d = Atomics.load(ctl, 3)) < helpers; k++) if (k > 2000) Atomics.wait(ctl, 3, d, 1);
}

async function instantiate({ wasm, mt, threads }) {
  const now = () => performance.now() / 1000;
  if (mt && threads > 1) {
    const list = [];
    let timer;
    try {
      MEM = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true });
      ctl = new Int32Array(new SharedArrayBuffer(64));
      const mod = new WebAssembly.Module(mt);
      x = new WebAssembly.Instance(mod, { env: { memory: MEM, now, parallel_for } }).exports;
      await new Promise((resolve, reject) => {
        let up = 0;
        timer = setTimeout(() => reject(new Error("helper threads timed out")), 8000);
        for (let k = 1; k < threads; k++) {
          const w = new Worker(new URL("./helper-worker.js", self.location.href));
          list.push(w);
          w.onerror = reject;
          w.onmessage = () => { if (++up === threads - 1) resolve(); };
          w.postMessage({ mod, memory: MEM, ctl, top: x.tinyasr_alloc(1 << 20) + (1 << 20), tls: x.tinyasr_alloc(x.__tls_size.value) });
        }
      });
      helpers = list.length;
      return;
    } catch (err) {
      list.forEach(w => w.terminate());
      console.warn("Using one thread:", err);
    } finally { clearTimeout(timer); }
  }
  x = new WebAssembly.Instance(new WebAssembly.Module(wasm), { env: { now } }).exports;
  MEM = x.memory;
}

function endSession(emit) {
  if (!session) return;
  const ev = JSON.parse(str(x.tinyasr_session_finish(session)));
  x.tinyasr_session_free(session); session = 0;
  if (emit) postMessage({ type: "events", ev });
}

const handlers = {
  async init(m) {
    await instantiate(m);
    vad = new Uint8Array(m.vad); para = new Uint8Array(m.para);
    const l = put(new Uint8Array(m.lid));
    lid = x.tinylid_load(l[0], l[1]);
    free(l);
    if (!lid) throw new Error("language detector failed to load");
    const v = put(vad); x.tinylid_set_vad(lid, v[0], v[1]); free(v);
    if (helpers) x.tinylid_set_parallel_for(lid, x.tinyasr_web_parallel_for(), 0, helpers + 1);
    return { threads: helpers + 1 };
  },
  load({ buf }) {
    endSession(false);
    if (model) { x.tinyasr_free(model); model = 0; }  // one model in memory at a time
    const a = put(new Uint8Array(buf)), v = put(vad);
    try { model = withError((e, n) => x.tinyasr_load(a[0], a[1], v[0], v[1], e, n)); }
    finally { free(a); free(v); }
    const p = put(para), e = x.tinyasr_alloc(256);
    x.tinyasr_set_para(model, p[0], p[1], e, 256);
    free(p); x.tinyasr_dealloc(e, 256);
    if (helpers) x.tinyasr_set_parallel_for(model, x.tinyasr_web_parallel_for(), 0, helpers + 1);
    const langs = [];
    for (let i = 0; i < x.tinyasr_lang_count(model); i++) langs.push(str(x.tinyasr_lang(model, i)));
    return { langs };
  },
  detect({ pcm, candidates }) {
    const c = cstr(candidates), out = x.tinyasr_alloc(32), pr = x.tinyasr_alloc(4);
    const rc = withPcm(pcm, p => x.tinylid_detect(lid, p, pcm.length, c[0], out, 32, pr));
    const res = rc === 1 ? { lang: str(out), p: new Float32Array(MEM.buffer, pr, 1)[0] } : { lang: null, p: 0 };
    free(c); x.tinyasr_dealloc(out, 32); x.tinyasr_dealloc(pr, 4);
    return res;
  },
  start({ lang }) {
    endSession(false);
    const l = cstr(lang);
    try { session = withError((e, n) => x.tinyasr_session_new(model, l[0], x.tinyasr_clock(), 1, 0, e, n)); }
    finally { free(l); }
    return {};
  },
  audio({ pcm }) {
    if (session) postMessage({ type: "events", ev: JSON.parse(str(withPcm(pcm, p => x.tinyasr_session_push(session, p, pcm.length)))) });
  },
  stop() { endSession(true); return {}; },
  file({ pcm, lang, job }) {
    endSession(false);
    const l = cstr(lang);
    let f;
    try { f = withError((e, n) => x.tinyasr_file_new(model, l[0], 4, e, n)); }
    finally { free(l); }
    const total = pcm.length / 16000, words = [];
    const drain = () => { for (let r; (r = x.tinyasr_file_next(f));) words.push(...JSON.parse(str(r))); };
    try {
      for (let off = 0; off < pcm.length; off += 32000) {  // 2 s at a time, so the percentage moves steadily
        const part = pcm.subarray(off, off + 32000);
        withPcm(part, p => x.tinyasr_file_push(f, p, part.length));
        drain();
        postMessage({ type: "progress", job, done: Math.min(0.99, x.tinyasr_file_position(f) / total) });
      }
      x.tinyasr_file_finish(f); drain();
    } finally { x.tinyasr_file_free(f); }
    return { words };
  },
};

// messages run strictly one after another, also across the async start-up
let queue = Promise.resolve();
onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      const result = await handlers[data.type](data);
      if (data.id) postMessage({ type: "reply", id: data.id, result });
    } catch (err) {
      postMessage({ type: data.id ? "reply" : "error", id: data.id, error: String(err?.message || err) });
    }
  });
};
