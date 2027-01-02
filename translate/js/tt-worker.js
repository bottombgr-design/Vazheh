// Translation worker around tinytranslate's C API (WebAssembly), one thread.
let x, core = 0;
const pairs = new Map();  // "en>es" -> translator; the two most recent stay loaded (both sides of a conversation)

const mem = () => new Uint8Array(x.memory.buffer);
const put = bytes => {
  const p = x.tinytranslate_alloc(bytes.length);
  if (!p) throw new Error("out of memory");
  mem().set(bytes, p);
  return [p, bytes.length];
};
const free = ([p, n]) => x.tinytranslate_dealloc(p, n);
const str = p => { const m = mem(); let e = p; while (m[e]) e++; return new TextDecoder().decode(m.slice(p, e)); };

async function unpack(name, blob) {
  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  const stream = head[0] === 0x1f && head[1] === 0x8b ? blob.stream().pipeThrough(new DecompressionStream("gzip")) : blob.stream();
  try { return new Uint8Array(await new Response(stream).arrayBuffer()); }
  catch { throw new Error("damaged file: " + name); }
}
function loaded(make) {
  const err = x.tinytranslate_alloc(256);
  mem()[err] = 0;
  const handle = make(err, 256), message = str(err);
  x.tinytranslate_dealloc(err, 256);
  if (!handle) throw new Error(message || "the translator could not start");
  return handle;
}

const handlers = {
  init({ wasm }) { x = new WebAssembly.Instance(new WebAssembly.Module(wasm), {}).exports; },
  has({ pair }) { return pairs.has(pair); },
  async core({ blob }) {
    if (core) return;
    const a = put(await unpack("core", blob));
    try { core = loaded((e, n) => x.tinytranslate_core_load(a[0], a[1], e, n)); } finally { free(a); }
  },
  async pair({ pair, blobs }) {
    if (pairs.has(pair)) return;
    while (pairs.size >= 2) { const [key, t] = pairs.entries().next().value; x.tinytranslate_free(t); pairs.delete(key); }
    const held = [];
    try {
      for (const [i, blob] of blobs.entries()) held.push(put(await unpack(pair + " file " + i, blob)));
      pairs.set(pair, loaded((e, n) => x.tinytranslate_load(core, ...held.flat(), e, n)));
    } finally { held.forEach(free); }
  },
  translate({ pair, text, ctrl }) {
    const t = pairs.get(pair);
    if (!t) throw new Error("no translator for " + pair);
    pairs.delete(pair); pairs.set(pair, t);  // most recently used last
    const input = put(new TextEncoder().encode(text));
    try {
      const s = x.tinytranslate_stream_new(t, input[0], input[1], 0, 2, ctrl);
      if (!s) throw new Error("translation failed");
      let out = "";
      for (let p; (p = x.tinytranslate_stream_next(s));) out = str(p);
      x.tinytranslate_stream_free(s);
      return out.trim();
    } finally { free(input); }
  },
};

let queue = Promise.resolve();
onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try { postMessage({ id: data.id, result: await handlers[data.type](data) }); }
    catch (err) { postMessage({ id: data.id, error: String(err.message || err), dead: err instanceof WebAssembly.RuntimeError }); }
  });
};
